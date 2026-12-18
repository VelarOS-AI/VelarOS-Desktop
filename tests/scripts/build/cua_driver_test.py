"""在已打包的 Python 中验证 Cua 的参数和拒绝路径，不向系统发送输入。"""
import asyncio
import base64
from io import BytesIO
import json
from types import SimpleNamespace as Struct
import unittest
from unittest.mock import patch

from PIL import Image
from cua_helper import ComputerHelperError, Driver, native


class MockDriver:
    def __init__(self):
        self.calls = []
        self.refused = False
        self.window = Struct(pid=12, window_id=345, app_name="Notes", title="Doc",
                             is_on_screen=True, minimized=False, z_index=1, on_current_space=True,
                             bounds=Struct(x=-90, y=10, width=80, height=40))

    async def list_windows(self, query):
        return Struct(windows=[self.window])

    async def get_window_state(self, request):
        image = BytesIO()
        Image.new("RGB", (160, 80)).save(image, "PNG")
        element = Struct(role="input", label="secret", value="secret", is_password=True,
                         element_index=2, parent_index=None, frame=None, element_token="opaque", enabled=True)
        return Struct(pid=request.pid, window_id=request.window_id, elements=[element],
                      screenshot_frame_valid=True, truncated=False, degraded=False,
                      images=[Struct(data_base64=base64.b64encode(image.getvalue()))])

    async def call_tool(self, name, args):
        self.calls.append((name, json.loads(args)))
        return Struct(is_error=self.refused, action=None, error_code="refused")


class CuaAdapterTest(unittest.TestCase):
    def setUp(self):
        self.sdk = MockDriver()
        runner = asyncio.Runner()
        self.addCleanup(runner.close)
        self.call = Driver(self.sdk, runner.get_loop()).dispatch
        self.target = {"windowId": self.call("windows", {})[0]["id"]}
        guard = patch.object(native, "dispatch", side_effect=AssertionError("unexpected system input"))
        guard.start()
        self.addCleanup(guard.stop)

    def test_background_points_and_stale_images(self):
        shot = self.call("screenshot_window", self.target)
        at = dict(x=11, y=9, coordinateSpace="window", snapshotId=shot["snapshotId"])
        self.assertEqual(self.call("left_click", at)["x"], -79)
        self.call("scroll", dict(at=at, deltaY=75))
        self.call("drag", {"from": at, "to": dict(at, x=18)})
        self.assertEqual([name for name, _ in self.sdk.calls], ["click", "scroll", "scroll", "drag"])
        for _, params in self.sdk.calls:
            self.assertEqual(params["target"], dict(kind="window", pid=12, window_id=345))
            self.assertEqual(params["delivery_mode"], "background")
        self.assertEqual(self.sdk.calls[0][1]["x"], 22)
        self.assertEqual(self.sdk.calls[-1][1]["to_x"], 36)
        self.sdk.refused = True
        with self.assertRaises(ComputerHelperError):
            self.call("left_click", at)
        self.assertEqual(len(self.sdk.calls), 5)
        self.sdk.refused = False
        self.sdk.window.bounds.x += 1
        with self.assertRaises(ComputerHelperError):
            self.call("left_click", at)
        self.sdk.window.bounds.x -= 1
        self.call("screenshot_window", self.target)
        with self.assertRaises(ComputerHelperError):
            self.call("left_click", at)
        self.assertEqual(len(self.sdk.calls), 5)

    def test_semantics_and_real_keyboard(self):
        tree = self.call("ui_tree", self.target)
        self.assertNotIn("secret", json.dumps(tree))
        self.assertNotIn("opaque", json.dumps(tree))
        element = dict(treeId=tree["treeId"], elementId=tree["nodes"][0]["id"])
        self.call("invoke_element", element)
        self.call("set_element_value", dict(element, value="abc"))
        self.assertEqual(self.sdk.calls[0], ("click", dict(element_token="opaque", delivery_mode="background")))
        self.assertEqual(self.sdk.calls[1], ("set_value", dict(element_token="opaque", value="abc")))
        self.sdk.window.pid += 1
        with self.assertRaises(ComputerHelperError):
            self.call("invoke_element", element)
        self.call("key", dict(keys="cmd+a"))
        self.call("type", dict(text="测试"))
        for _, params in self.sdk.calls[2:]:
            self.assertEqual(params["target"], dict(kind="desktop", display_id="primary"))
            self.assertEqual(params["delivery_mode"], "foreground")


if __name__ == "__main__":
    unittest.main()
