# OpenPencil preview assets

The viewer JS and WASM come from @zseven-w/op-web-sdk 0.8.0
(archive SHA-1 1a31336bbec008f8778122de9540bea652f94778). The bundled WASM is
the package's optimized binary. The viewer script resolves CanvasKit
relative to its own URL so the same assets work in a scoped in-app
viewer and on the web. It sizes the CanvasKit framebuffer to the preview's
physical pixels while keeping viewport and pointer coordinates in CSS pixels.
The preview can also run CanvasKit on an offscreen canvas inside its document
worker. The same SDK renders on the page when a WebView cannot transfer the
canvas or create a worker WebGL context.
[npm archive](https://registry.npmjs.org/@zseven-w/op-web-sdk/-/op-web-sdk-0.8.0.tgz)

The bundled WASM draws placeholders for embedded images. The local viewer
resolves `op-image:` references and inline raster data URLs for image nodes and
rectangular image fills. It gives CanvasKit the decoded image at the original
paint position, preserving clipping, opacity, and the order of overlays. The
viewer uses the original document for inspection and SVG export.

The CanvasKit JS and WASM are the pair distributed with
[OpenPencil's web host](https://github.com/ZSeven-W/openpencil/tree/main/crates/op-host-web/assets/canvaskit).
The files have these SHA-256 hashes.

- JS: b2556106b80c5ff3041f3888d55e602636e1812c98cf77a72e7c328c8036c838
- WASM: 2abfa191f92f0aee6e0c8e3ff9612294a7721a40761216867c1c059e7993c9d3

The package includes the upstream [MIT](LICENSE-OpenPencil) and
[Skia](canvaskit/LICENSE-Skia) license notices.
