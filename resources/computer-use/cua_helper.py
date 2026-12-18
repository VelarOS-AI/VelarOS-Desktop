"""VelarOS stdio 到官方 Cua Driver 的宿主适配器。窗口动作绝不改投前台。"""
from __future__ import annotations

import asyncio
import base64
from collections import OrderedDict
from io import BytesIO
import json
import os
import secrets
import sys
import time

os.environ.update(DO_NOT_TRACK="1", CUA_DRIVER_RS_TELEMETRY_ENABLED="false",
                  CUA_DRIVER_RS_NO_OVERLAY="1", CUA_DRIVER_DISABLE_RUN_SCRIPT="1", CUA_DRIVER_ALLOW_BRIEF_FOREGROUND="0",
                  CUA_DRIVER_WINDOW_CHANGE_TIMEOUT_MS="0")

from PIL import Image
from computer_helper_common import ComputerHelperError, run_stdio_loop
from computer_recording import record

if sys.platform == "darwin":
    import mac_helper as native
elif sys.platform == "win32":
    import win_helper as native
else:
    import linux_helper as native

from cua_driver import CuaDriver, GetWindowStateInput, ListWindowsInput

DESKTOP = {"kind": "desktop", "display_id": "primary"}


def require(valid, message):
    if not valid:
        raise ComputerHelperError("CONFLICT", message)


def bounds(window):
    rect = window.bounds
    return dict(x=round(rect.x), y=round(rect.y), width=round(rect.width), height=round(rect.height))


def target(window):
    return dict(kind="window", pid=window.pid, window_id=window.window_id)


def remember(cache, key, value):
    cache[key] = value
    cache.move_to_end(key)
    if len(cache) > 8:
        cache.popitem(last=False)


class Driver:
    def __init__(self, sdk, loop):
        self.sdk = sdk
        self.run = loop.run_until_complete
        self.ids = {}
        self.trees = OrderedDict()
        self.views = OrderedDict()
        self.primary = None

    def call(self, name, **args):
        result = self.run(self.sdk.call_tool(name, json.dumps(args)))
        if result.is_error:
            raise ComputerHelperError("UNAVAILABLE", f"Cua Driver {name}: {result.error_code or 'refused'}; observe again")
        if result.action and result.action.effect.name in ("PARTIAL", "REFUSED", "SUSPECTED_NOOP"):
            raise ComputerHelperError("UNAVAILABLE", f"Cua Driver {name}: {result.action.effect.name}; verify before retry")
        return result

    def windows(self):
        rows = self.run(self.sdk.list_windows(ListWindowsInput(pid=None, on_screen_only=True))).windows
        live = {}
        for w in rows:
            if not w.pid or not w.is_on_screen or w.minimized or w.on_current_space is False:
                continue
            if w.bounds.width <= 0 or w.bounds.height <= 0:
                continue
            key = (w.pid, w.window_id, w.app_name)
            live[key] = w
        self.ids = {key: self.ids.get(key) or "window_" + secrets.token_urlsafe(18) for key in live}
        return {self.ids[key]: row for key, row in live.items()}

    def window(self, key):
        w = self.windows().get(key)
        require(w, "Window closed or changed; enumerate windows again")
        return w

    def describe(self, key, w):
        return dict(id=key, processId=w.pid, appName=w.app_name, title=w.title,
                    bounds=bounds(w), zIndex=w.z_index)

    def state(self, key, tree=None):
        w = self.window(key)
        semantic = tree is not None
        request = GetWindowStateInput(pid=w.pid, window_id=w.window_id, session=None, query=None,
            include_accessibility_tree=semantic, include_screenshot=not semantic, screenshot_out_file=None,
            max_depth=tree.get("maxDepth", 6) if semantic else None,
            max_elements=tree.get("maxNodes", 200) if semantic else None,
            max_dimension=None, max_image_dimension=None, tree_format="elements")
        state = self.run(self.sdk.get_window_state(request))
        require((state.pid, state.window_id) == (w.pid, w.window_id) and bounds(self.window(key)) == bounds(w),
                "Window changed during observation")
        return w, state

    def tree(self, p):
        key = p["windowId"]
        _, state = self.state(key, p)
        nodes, tokens = [], {}
        for item in (state.elements or [])[:p.get("maxNodes", 200)]:
            node_id = f"element_{item.element_index}"
            frame = item.frame
            box = dict(x=round(frame.x), y=round(frame.y), width=round(frame.w), height=round(frame.h)) if frame else dict(x=0, y=0, width=0, height=0)
            label = "" if item.is_password else (item.label or "")[:512]
            node = dict(id=node_id, role=item.role, name=label, automationId="",
                        enabled=item.enabled is not False and bool(item.element_token), bounds=box)
            if item.parent_index is not None:
                node["parentId"] = f"element_{item.parent_index}"
            nodes.append(node)
            if node["enabled"]:
                tokens[node_id] = item.element_token
        tree_id = "tree_" + secrets.token_urlsafe(18)
        remember(self.trees, tree_id, (time.monotonic(), key, tokens))
        return dict(treeId=tree_id, windowId=key, nodes=nodes, truncated=bool(state.truncated),
                    warnings=[state.degraded_reason or "Incomplete accessibility tree"] if state.degraded else [])

    def element(self, p, write):
        cached = self.trees.get(p["treeId"])
        require(cached and time.monotonic() - cached[0] <= 30, "Expired tree; query uiTree again")
        _, key, tokens = cached
        self.window(key)
        token = tokens.get(p["elementId"])
        require(token, "Control unavailable; query uiTree again")
        if write:
            self.call("set_value", element_token=token, value=p["value"])
        else:
            self.call("click", element_token=token, delivery_mode="background")
        return dict(treeId=p["treeId"], elementId=p["elementId"], action="set-value" if write else "invoke")

    def capture(self, key):
        w, state = self.state(key)
        require(state.images and state.screenshot_frame_valid is not False, "Window screenshot unavailable")
        with Image.open(BytesIO(base64.b64decode(state.images[0].data_base64))) as image:
            return w, image.convert("RGB")

    def screenshot(self, key):
        self.views.pop(key, None)
        w, image = self.capture(key)
        b = bounds(w)
        size = b["width"], b["height"]
        snapshot = "screen_" + secrets.token_urlsafe(18)
        # 同一窗口只允许使用最近一帧。保留原图比例供 Cua 使用，模型始终看逻辑尺寸。
        remember(self.views, key, (snapshot, b, image.size))
        output = BytesIO()
        image.resize(size, Image.Resampling.LANCZOS).save(output, format="JPEG", quality=85)
        return dict(windowId=key, processId=w.pid, snapshotId=snapshot, displayId=0, scaleFactor=1,
                    width=size[0], height=size[1], displayWidth=size[0], displayHeight=size[1],
                    originX=b["x"], originY=b["y"], format="jpeg",
                    base64=base64.b64encode(output.getvalue()).decode("ascii"))

    def screen(self):
        self.primary = None
        display = native.screen_size({})
        shot = self.call("get_desktop_state", max_image_dimension=0)
        require(shot.images, "Desktop screenshot unavailable")
        with Image.open(BytesIO(base64.b64decode(shot.images[0].data_base64))) as source:
            image = source.convert("RGB")
        snapshot = native.SCREEN_SNAPSHOTS.capture(display, native.screen_size({}))
        self.primary = snapshot, image.size
        size = display["width"], display["height"]
        output = BytesIO()
        image.resize(size, Image.Resampling.LANCZOS).save(output, format="JPEG", quality=85)
        return dict(**display, snapshotId=snapshot, displayWidth=size[0], displayHeight=size[1],
                    format="jpeg", base64=base64.b64encode(output.getvalue()).decode("ascii"))

    def point(self, p):
        if p.get("coordinateSpace") != "window":
            gx, gy, display = native.DESKTOP.resolve_point(p)
            require(display and self.primary and p["snapshotId"] == self.primary[0], "Take a new desktop screenshot")
            width, height = self.primary[1]
            return DESKTOP, p["x"] * width / display["width"], p["y"] * height / display["height"], gx, gy
        for key, (snapshot, rect, size) in self.views.items():
            if p["snapshotId"] != snapshot:
                continue
            w = self.window(key)
            x, y = p["x"], p["y"]
            require(bounds(w) == rect and 0 <= x < rect["width"] and 0 <= y < rect["height"],
                    "Window changed or point out of bounds")
            return (target(w), x * size[0] / rect["width"], y * size[1] / rect["height"],
                    x + rect["x"], y + rect["y"])
        raise ComputerHelperError("screen_snapshot_stale", "Take a new window screenshot")

    def pointer(self, command, p):
        start = p.get("at", p.get("from", p))
        dest, x, y, gx, gy = self.point(start)
        mode = "background" if dest != DESKTOP else "foreground"
        common = dict(target=dest, delivery_mode=mode)
        if command == "left_click":
            button, count = p.get("button", "left"), p.get("count", 1)
            self.call("click", **common, x=x, y=y, button=button, count=count)
            receipt = dict(snapshotId=p["snapshotId"], coordinateSpace=p["coordinateSpace"],
                           x=gx, y=gy, button=button, count=count)
            receipt["displayId"] = 0 if dest != DESKTOP else native.SCREEN_SNAPSHOTS.binding(p["snapshotId"])["displayId"]
            return receipt
        if command == "scroll":
            dx, dy = p.get("deltaX", 0), p.get("deltaY", 0)
            for delta, positive, negative in ((dy, "down", "up"), (dx, "right", "left")):
                for offset in range(0, abs(delta), 50):
                    self.call("scroll", **common, x=x, y=y, by="line", amount=min(50, abs(delta) - offset),
                              direction=positive if delta > 0 else negative)
            return dict(deltaX=dx, deltaY=dy)
        end, tx, ty, _, _ = self.point(p["to"])
        require(dest == end, "Drag endpoints must address the same window")
        require(not any(k.startswith("mouse:") for k in native.DESKTOP.inputs.held),
                "Release held mouse buttons before dragging")
        self.call("drag", **common, from_x=x, from_y=y, to_x=tx, to_y=ty,
                  duration_ms=p.get("durationMs", 500), button=p.get("button", "left"))
        return {"dragged": True}

    def dispatch(self, command, p):
        if command == "capabilities":
            return dict(platform=sys.platform, windows=True, uiTree=True, captureMode="window", recording=True,
                        limitations=["Cua Driver 0.73.7. Verify action results by observing the target again."])
        if command == "windows":
            return [self.describe(key, w) for key, w in self.windows().items()]
        if command == "screenshot":
            return self.screen()
        if command == "screenshot_window":
            return self.screenshot(p["windowId"])
        if command == "ui_tree":
            return self.tree(p)
        if command in ("invoke_element", "set_element_value"):
            return self.element(p, command == "set_element_value")
        if command == "focus_window":
            key = p["windowId"]
            w = self.window(key)
            self.call("bring_to_front", pid=w.pid, window_id=w.window_id)
            return self.describe(key, self.window(key))
        if command in ("left_click", "scroll", "drag"):
            # Cua 的桌面目标只覆盖主屏。显式全局坐标和跨屏拖拽沿用系统坐标端口。
            points = [p["from"], p["to"]] if command == "drag" else [p.get("at", p)]
            spaces = {point.get("coordinateSpace", "global") for point in points}
            if "global" in spaces:
                require("window" not in spaces, "Cannot drag between a window and the desktop")
                return native.dispatch(command, p)
            return self.pointer(command, p)
        if command == "type":
            self.call("type_text", target=DESKTOP, delivery_mode="foreground", text=p["text"], literal=True)
            return {"typed": len(p["text"])}
        if command == "key":
            keys = [part.strip() for part in p["keys"].split("+") if part.strip()]
            args = dict(target=DESKTOP, delivery_mode="foreground")
            if len(keys) == 1:
                self.call("press_key", **args, key=keys[0])
            else:
                self.call("hotkey", **args, keys=keys)
            return {"pressed": keys}
        if command == "record" and "windowId" in p:
            key = p["windowId"]
            self.views.pop(key, None)
            return record(p, lambda: self.capture(key)[1])
        # 保留桌面几何、主屏逻辑像素、限时录像和手动按住/释放合同，不在 Cua 失败后重放。
        if command in ("check", "screen_size", "record", "mouse_move", "mouse_down", "mouse_up",
                       "key_down", "key_up", "release_inputs"):
            return native.dispatch(command, p)
        raise ComputerHelperError("UNAVAILABLE", "Unsupported command")


if __name__ == "__main__":
    with asyncio.Runner() as runner:
        sdk = CuaDriver.create(embedded=True)
        try:
            run_stdio_loop(Driver(sdk, runner.get_loop()).dispatch)
        finally:
            try:
                native.DESKTOP.inputs.release_inputs()
            finally:
                runner.run(sdk.shutdown())
