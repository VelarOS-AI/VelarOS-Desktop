import { resolve } from 'path'
import { defineConfig } from 'electron-vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { createRendererBuildCspPlugin, rendererDevCsp } from './dev/electron-vite/rendererCsp'
import {
  createDevComponentBoundaryVitePlugin,
  createDevScopedName,
} from './dev/electron-vite/rendererDevSupport'

export default defineConfig(({ mode }) => {
  const enableSourceMaps = mode !== 'production'
  const enableAirJelly = mode !== 'production'
  const define = {
    __VELAROS_ENABLE_AIRJELLY__: JSON.stringify(enableAirJelly),
  }

  return {
    main: {
      define,
      build: {
        // Exclude @velaros/workspace from externalization so Vite bundles it
        // as CJS-compatible code. The package is ESM-only and Electron's main
        // process loads modules via CJS require — bundling avoids the ESM/CJS mismatch.
        externalizeDeps: { exclude: ['@velaros/workspace'] },
        sourcemap: enableSourceMaps,
        rollupOptions: {
          // @napi-rs/canvas is optional/native — keep it external
          external: ['@napi-rs/canvas'],
        },
      },
      resolve: {
        alias: {
          '@shared': resolve('src/shared'),
        },
      },
    },
    preload: {
      define,
      build: {
        externalizeDeps: true,
        sourcemap: enableSourceMaps,
      },
      resolve: {
        alias: {
          '@shared': resolve('src/shared'),
        },
      },
    },
    renderer: {
      define,
      server: {
        headers: {
          'Content-Security-Policy': rendererDevCsp,
        },
        port: 5200,
      },
      resolve: {
        alias: {
          '@': resolve('src/renderer/src'),
          '@shared': resolve('src/shared'),
        },
      },
      css: {
        modules: {
          generateScopedName:
            mode === 'development' ? createDevScopedName : '[name]__[local]___[hash:base64:5]',
        },
      },
      plugins: [
        createRendererBuildCspPlugin(),
        createDevComponentBoundaryVitePlugin(mode),
        react(),
        tailwindcss(),
      ],
    },
  }
})
