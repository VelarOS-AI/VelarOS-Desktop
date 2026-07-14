// electron.vite.config.ts
import { resolve as resolve2 } from "node:path";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "electron-vite";

// dev/electron-vite/rendererCsp.ts
var WidgetExternalSources = ["https:"];
var ScriptSources = ["'self'", "'unsafe-inline'", "velaros-grammar:", ...WidgetExternalSources];
var StyleSources = ["'self'", "'unsafe-inline'", ...WidgetExternalSources];
var FrameSources = ["'self'", "blob:"];
function buildCsp(directives) {
  return Object.entries(directives).map(([directive, values]) => `${directive} ${values.join(" ")}`).join("; ");
}
var rendererDevCsp = buildCsp({
  "default-src": ["'self'"],
  "base-uri": ["'self'"],
  "form-action": ["'self'"],
  "frame-ancestors": ["'none'"],
  "object-src": ["'none'"],
  "frame-src": FrameSources,
  "script-src": ScriptSources,
  "style-src": StyleSources,
  "img-src": ["'self'", "data:", "blob:", "https:", "http:"],
  "font-src": ["'self'", "data:"],
  "connect-src": ["'self'", "ws:", "wss:", "http:", "https:"]
});
var rendererBuildCsp = buildCsp({
  "default-src": ["'self'"],
  "base-uri": ["'self'"],
  "form-action": ["'self'"],
  "frame-ancestors": ["'none'"],
  "object-src": ["'none'"],
  "frame-src": FrameSources,
  "script-src": ScriptSources,
  "style-src": StyleSources,
  "img-src": ["'self'", "data:", "blob:", "https:"],
  "font-src": ["'self'", "data:"],
  "connect-src": ["'self'", ...WidgetExternalSources]
});
function createRendererBuildCspPlugin() {
  return {
    name: "renderer-build-csp-plugin",
    apply: "build",
    transformIndexHtml() {
      return [
        {
          tag: "meta",
          attrs: {
            "http-equiv": "Content-Security-Policy",
            content: rendererBuildCsp
          },
          injectTo: "head"
        }
      ];
    }
  };
}

// dev/electron-vite/rendererDevSupport.ts
import { basename } from "node:path";
var babelCorePromise = null;
async function loadBabelCore() {
  babelCorePromise ??= import("@babel/core");
  return babelCorePromise;
}
function createDevScopedName(localName, filename) {
  const fileName = basename(filename).replace(/\.(module\.)?(css|scss|sass|less)$/, "");
  return `${fileName}__${localName}`;
}
function isPascalCaseName(name) {
  return !!name && /^[A-Z]/.test(name);
}
function getComponentNameFromFunctionPath(path) {
  if (isPascalCaseName(path.node.id?.name)) return path.node.id.name;
  const parent = path.parentPath;
  if (parent?.isVariableDeclarator?.() && isPascalCaseName(parent.node.id?.name)) return parent.node.id.name;
  if (!parent?.isCallExpression?.()) return null;
  const immediateDeclarator = parent.parentPath;
  if (immediateDeclarator?.isVariableDeclarator?.() && isPascalCaseName(immediateDeclarator.node.id?.name)) return immediateDeclarator.node.id.name;
  const wrappedDeclarator = parent.parentPath?.parentPath;
  if (wrappedDeclarator?.isVariableDeclarator?.() && isPascalCaseName(wrappedDeclarator.node.id?.name)) return wrappedDeclarator.node.id.name;
  return null;
}
function isHostJsxName(nameNode) {
  if (nameNode?.type !== "JSXIdentifier") return false;
  return /^[a-z]/.test(nameNode.name);
}
function hasJsxAttribute(openingElement, attributeName) {
  return openingElement.attributes.some(
    (attribute) => attribute?.type === "JSXAttribute" && attribute.name?.name === attributeName
  );
}
function addComponentAttributeToJsxElement(path, componentName, t) {
  const openingElement = path.node.openingElement;
  if (!isHostJsxName(openingElement.name) || hasJsxAttribute(openingElement, "data-component")) return;
  openingElement.attributes.push(
    t.jsxAttribute(t.jsxIdentifier("data-component"), t.stringLiteral(componentName))
  );
}
function annotateReturnedExpression(path, componentName, t) {
  if (path.isJSXElement?.()) {
    addComponentAttributeToJsxElement(path, componentName, t);
    return;
  }
  if (path.isConditionalExpression?.()) {
    annotateReturnedExpression(path.get("consequent"), componentName, t);
    annotateReturnedExpression(path.get("alternate"), componentName, t);
    return;
  }
  if (path.isLogicalExpression?.()) {
    annotateReturnedExpression(path.get("right"), componentName, t);
    return;
  }
  if (path.isSequenceExpression?.()) {
    const expressions = path.get("expressions");
    const lastExpression = expressions[expressions.length - 1];
    if (lastExpression) {
      annotateReturnedExpression(lastExpression, componentName, t);
    }
    return;
  }
  if (path.isParenthesizedExpression?.()) {
    annotateReturnedExpression(path.get("expression"), componentName, t);
    return;
  }
  if (path.isTSAsExpression?.() || path.isTSSatisfiesExpression?.() || path.isTSNonNullExpression?.() || path.isTypeCastExpression?.()) {
    annotateReturnedExpression(path.get("expression"), componentName, t);
  }
}
function devBindDataComponentBabelPlugin({ types: t }) {
  return {
    name: "dev-bind-data-component-plugin",
    visitor: {
      FunctionDeclaration(path) {
        const componentName = getComponentNameFromFunctionPath(path);
        if (!componentName) return;
        path.get("body").traverse({
          ReturnStatement(returnPath) {
            if (returnPath.getFunctionParent() !== path) return;
            const argumentPath = returnPath.get("argument");
            if (Array.isArray(argumentPath) || !argumentPath.node) return;
            annotateReturnedExpression(argumentPath, componentName, t);
          }
        });
      },
      FunctionExpression(path) {
        const componentName = getComponentNameFromFunctionPath(path);
        if (!componentName) return;
        path.get("body").traverse({
          ReturnStatement(returnPath) {
            if (returnPath.getFunctionParent() !== path) return;
            const argumentPath = returnPath.get("argument");
            if (Array.isArray(argumentPath) || !argumentPath.node) return;
            annotateReturnedExpression(argumentPath, componentName, t);
          }
        });
      },
      ArrowFunctionExpression(path) {
        const componentName = getComponentNameFromFunctionPath(path);
        if (!componentName) return;
        const bodyPath = path.get("body");
        if (bodyPath.isBlockStatement?.()) {
          bodyPath.traverse({
            ReturnStatement(returnPath) {
              if (returnPath.getFunctionParent() !== path) return;
              const argumentPath = returnPath.get("argument");
              if (Array.isArray(argumentPath) || !argumentPath.node) return;
              annotateReturnedExpression(argumentPath, componentName, t);
            }
          });
          return;
        }
        annotateReturnedExpression(bodyPath, componentName, t);
      }
    }
  };
}
function createDevBindDataComponentVitePlugin() {
  return {
    name: "dev-bind-data-component-vite-plugin",
    enforce: "pre",
    async transform(code, id) {
      if (!id.includes("/src/renderer/src/") || !/\.(t|j)sx$/.test(id)) return null;
      const { transformAsync } = await loadBabelCore();
      const result = await transformAsync(code, {
        filename: id,
        babelrc: false,
        configFile: false,
        sourceMaps: true,
        parserOpts: {
          sourceType: "module",
          plugins: ["jsx", "typescript"]
        },
        plugins: [devBindDataComponentBabelPlugin]
      });
      if (!result?.code) return null;
      return {
        code: result.code,
        map: result.map ?? null
      };
    }
  };
}

// dev/electron-vite/rendererResolveAliases.ts
import { resolve } from "node:path";
function createRendererResolveAliases(rootDir = process.cwd()) {
  const fromRoot = (...segments) => resolve(rootDir, ...segments);
  return [
    {
      find: /^@business$/,
      replacement: fromRoot("src/renderer/src/components/business/index.ts")
    },
    {
      find: /^@business\/(.+)$/,
      replacement: fromRoot("src/renderer/src/components/business/$1")
    },
    {
      find: /^@business-styles\/(.+)$/,
      replacement: fromRoot("src/renderer/src/styles/components/business/$1")
    },
    { find: "@components", replacement: fromRoot("src/renderer/src/components") },
    { find: "@utils", replacement: fromRoot("src/renderer/src/utils") },
    { find: "@hooks", replacement: fromRoot("src/renderer/src/hooks") },
    { find: "@features", replacement: fromRoot("src/renderer/src/features") },
    { find: "@pages", replacement: fromRoot("src/renderer/src/pages") },
    { find: "@styles", replacement: fromRoot("src/renderer/src/styles") },
    { find: "@", replacement: fromRoot("src/renderer/src") },
    { find: "@shared", replacement: fromRoot("src/shared") },
    {
      find: /^@velaros\/core$/,
      replacement: fromRoot("packages/core/src/index.ts")
    },
    {
      find: /^@velaros\/core\/(.+)$/,
      replacement: fromRoot("packages/core/src/$1")
    },
    {
      find: /^@velaros\/html-artifacts$/,
      replacement: fromRoot("packages/html-artifacts/src/index.ts")
    },
    {
      find: /^@velaros\/html-artifacts\/(.+)$/,
      replacement: fromRoot("packages/html-artifacts/src/$1")
    },
    {
      find: /^@velaros\/ipc$/,
      replacement: fromRoot("packages/ipc/src/index.ts")
    },
    {
      find: /^@velaros\/ipc\/(.+)$/,
      replacement: fromRoot("packages/ipc/src/$1")
    },
    {
      find: /^@velaros\/ui$/,
      replacement: fromRoot("packages/ui/src/index.ts")
    },
    {
      find: /^@velaros\/ui\/(.+)$/,
      replacement: fromRoot("packages/ui/src/$1")
    }
  ];
}

// electron.vite.config.ts
function isEnabledEnv(value) {
  return value === "1" || value?.toLowerCase() === "true";
}
var electron_vite_config_default = defineConfig(({ mode }) => {
  const enableDevSourceMaps = isEnabledEnv(process.env.VELAROS_DEV_SOURCEMAP);
  const enableSourceMaps = mode !== "production" && (mode !== "development" || enableDevSourceMaps);
  const enableDevBindDataComponent = mode === "development" && isEnabledEnv(process.env.VELAROS_DEV_BIND_DATA_COMPONENT);
  return {
    main: {
      build: {
        // Exclude internal ESM workspaces from externalization so Vite bundles
        // them as CJS-compatible code for Electron's main-process require.
        externalizeDeps: {
          exclude: [
            "@velaros/agent-runtime",
            "@velaros/browser-tools",
            "@velaros/browser-runtime",
            "@velaros/computer-runtime",
            "@velaros/computer-tools",
            "@velaros/core",
            "@velaros/ipc",
            "@velaros/model-runtime",
            "@velaros/memory",
            "@velaros/office-tools",
            "@velaros/system-tools",
            "@velaros/workspace"
          ]
        },
        sourcemap: enableSourceMaps,
        // vendor 的 DevTools trace 引擎 bundle 里有懒加载 worker 的变量拼接 import，
        // 运行时不会触发，跳过 dynamic-import-vars 插件的转换检查。
        dynamicImportVarsOptions: {
          exclude: [resolve2("packages/browser-runtime/vendor/**")]
        },
        rollupOptions: {
          treeshake: mode === "development" ? false : void 0,
          // @napi-rs/canvas is optional/native — keep it external
          external: (id) => id === "@napi-rs/canvas" || id === "gpt-tokenizer/encoding/o200k_base" || id === "@colbymchenry/codegraph" || id.startsWith("@colbymchenry/codegraph-") || id.startsWith("@modelcontextprotocol/sdk")
        }
      },
      resolve: {
        alias: {
          "@velaros/agent-runtime": resolve2("packages/agent-runtime/src"),
          "@velaros/browser-tools": resolve2("packages/browser-tools/src"),
          "@velaros/browser-runtime": resolve2("packages/browser-runtime/src"),
          "@velaros/computer-runtime": resolve2("packages/computer-runtime/src"),
          "@velaros/computer-tools": resolve2("packages/computer-tools/src"),
          "@velaros/core": resolve2("packages/core/src"),
          "@velaros/ipc": resolve2("packages/ipc/src"),
          "@velaros/model-runtime": resolve2("packages/model-runtime/src"),
          "@velaros/memory": resolve2("packages/memory/src"),
          "@velaros/office-tools": resolve2("packages/office-tools/src"),
          "@velaros/system-tools": resolve2("packages/system-tools/src"),
          "@velaros/workspace": resolve2("packages/workspace/src"),
          "@shared": resolve2("src/shared")
        }
      }
    },
    preload: {
      build: {
        externalizeDeps: {
          exclude: ["@velaros/core", "@velaros/ipc"]
        },
        sourcemap: enableSourceMaps
      },
      resolve: {
        alias: {
          "@velaros/core": resolve2("packages/core/src"),
          "@velaros/ipc": resolve2("packages/ipc/src"),
          "@shared": resolve2("src/shared")
        }
      }
    },
    renderer: {
      server: {
        headers: {
          "Content-Security-Policy": rendererDevCsp
        },
        port: 5200
      },
      resolve: {
        alias: createRendererResolveAliases()
      },
      css: {
        modules: {
          generateScopedName: mode === "development" ? createDevScopedName : "[name]__[local]___[hash:base64:5]"
        }
      },
      plugins: [
        createRendererBuildCspPlugin(),
        ...enableDevBindDataComponent ? [createDevBindDataComponentVitePlugin()] : [],
        react(),
        tailwindcss()
      ]
    }
  };
});
export {
  electron_vite_config_default as default
};
