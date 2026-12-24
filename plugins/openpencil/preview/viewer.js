// wasm/snippets/op-host-web-c0696e2efbd71421/src/op_ck_bridge.js
let offscreen;
const embeddedImagesByCanvas = new Map();

function rgbKey(r, g, b) {
  return (Math.round(r * 255) << 16) | (Math.round(g * 255) << 8) | Math.round(b * 255);
}

// The 0.8.0 WASM uses the path backend for layout and z-order, but emits a
// placeholder for image nodes. Assign preview-only fills and draw the decoded
// image in that same paint slot so ancestor clipping and overlays still work.
function prepareEmbeddedImages(text) {
  const paints = new Map();
  if (!/"(?:src|url)"\s*:\s*"(?:op-image:|data:image\/)/.test(text)) return { text, paints };

  const document = JSON.parse(text);
  const reserved = new Set();
  function visit(value, callback) {
    if (value === null || typeof value !== "object") return;
    callback(value);
    for (const child of Object.values(value)) visit(child, callback);
  }
  visit(document, object => {
    for (const value of Object.values(object)) {
      if (typeof value !== "string") continue;
      const shortHex = /^#([a-f\d]{3,4})$/i.exec(value)?.[1];
      const hex = /^#([a-f\d]{6})(?:[a-f\d]{2})?$/i.exec(value)?.[1] ??
        shortHex?.slice(0, 3).replace(/./g, channel => channel.repeat(2));
      if (hex) reserved.add(parseInt(hex, 16));
      const rgb = /^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)[,\s)]/i.exec(value);
      if (rgb) reserved.add((Number(rgb[1]) << 16) | (Number(rgb[2]) << 8) | Number(rgb[3]));
    }
  });

  const markers = new Map();
  let next = 0xfa0000;
  function paintFor(source, fit) {
    if (typeof source !== "string") return;
    const data = source.startsWith("op-image:") ? document.images?.[source.slice(9)] : source;
    if (typeof data !== "string" || !/^data:image\/(?:png|jpeg|webp|gif);base64,/i.test(data)) return;
    const mode = fit === "fit" || fit === "contain" ? "contain" : fit === "stretch" ? "stretch" : "cover";
    const existing = markers.get(data)?.get(mode);
    if (existing) return existing;
    while (reserved.has(next)) next++;
    if (next > 0xffffff) return;
    const marker = { type: "solid", color: `#${next.toString(16)}` };
    paints.set(next++, { data, mode });
    if (!markers.has(data)) markers.set(data, new Map());
    markers.get(data).set(mode, marker);
    return marker;
  }
  visit(document, object => {
    if (object.type === "image" && typeof object.src === "string") {
      const marker = paintFor(object.src, object.objectFit);
      if (marker) {
        object.type = "rectangle";
        object.fill = [marker];
      }
    }
    if (["frame", "rectangle"].includes(object.type) && Array.isArray(object.fill)) {
      object.fill = object.fill.map(fill => {
        if (fill?.type !== "image") return fill;
        const marker = paintFor(fill.url, fill.mode);
        return marker ? { ...fill, ...marker } : fill;
      });
    }
  });
  return { text: paints.size ? JSON.stringify(document) : text, paints };
}

function loadScript(src) {
  return new Promise((res, rej) => {
    if (window.CanvasKitInit) return res();
    const s = document.createElement("script");
    s.src = src;
    s.onload = res;
    s.onerror = () => rej(new Error("failed to load " + src));
    document.head.appendChild(s);
  });
}
function copyBytes(u8) {
  return u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength);
}
async function opCkInit(canvasId) {
  const script = new URL("./canvaskit/canvaskit.js", import.meta.url).href;
  if (offscreen) {
    if (typeof CanvasKitInit !== "function") importScripts(script);
  } else {
    await loadScript(script);
  }
  const CK = await CanvasKitInit({ locateFile: (f) => new URL("./canvaskit/" + f, import.meta.url).href });
  const el = offscreen?.canvas ?? document.getElementById(canvasId);
  const context = CK.MakeWebGLContext(CK.GetWebGLContext(el));
  if (!context) throw new Error("CanvasKit: could not create a WebGL context");
  let surface;
  let canvas;
  let pixelRatio = 1;
  const systemTypefaces = [];
  const systemTypefaceKeys = /* @__PURE__ */ new Set();
  const importedTypefaces = /* @__PURE__ */ new Map();
  const coverageCache = /* @__PURE__ */ new Map();
  const browserTextCanvas = offscreen ? new OffscreenCanvas(1, 1) : document.createElement("canvas");
  const browserTextCtx = browserTextCanvas.getContext("2d", { willReadFrequently: true });
  const browserTextCache = /* @__PURE__ */ new Map();
  const embedded = embeddedImagesByCanvas.get(canvasId);
  const decoded = new Map();
  let paints;
  function disposeEmbeddedImages() {
    for (const image of decoded.values()) image?.delete();
    decoded.clear();
  }
  if (embedded) embedded.dispose = disposeEmbeddedImages;
  function drawEmbeddedImage(x, y, width, height, radius, r, g, b, opacity) {
    const slot = paints?.get(rgbKey(r, g, b));
    if (!slot) return false;
    if (!decoded.has(slot.data)) {
      let image = null;
      try {
        const bytes = Uint8Array.from(atob(slot.data.slice(slot.data.indexOf(",") + 1)), byte => byte.charCodeAt(0));
        image = CK.MakeImageFromEncoded(bytes);
      } catch (_) {
        // A corrupt asset is isolated from the rest of the document.
      }
      decoded.set(slot.data, image);
    }
    const image = decoded.get(slot.data);
    if (!image || width <= 0 || height <= 0) return true;
    const source = CK.LTRBRect(0, 0, image.width(), image.height());
    const viewport = CK.LTRBRect(x, y, x + width, y + height);
    let destination = viewport;
    if (slot.mode !== "stretch") {
      const scale = (slot.mode === "cover" ? Math.max : Math.min)(width / image.width(), height / image.height());
      const insetX = (width - image.width() * scale) / 2;
      const insetY = (height - image.height() * scale) / 2;
      destination = CK.LTRBRect(x + insetX, y + insetY, x + width - insetX, y + height - insetY);
    }
    const paint = new CK.Paint();
    paint.setAlphaf(opacity);
    canvas.save();
    if (radius > 0) canvas.clipRRect(CK.RRectXY(viewport, radius, radius), CK.ClipOp.Intersect, true);
    else canvas.clipRect(viewport, CK.ClipOp.Intersect, true);
    canvas.drawImageRectOptions(image, source, destination, CK.FilterMode.Linear, CK.MipmapMode.None, paint);
    canvas.restore();
    paint.delete();
    return true;
  }
  let textDpr = 1;
  function setTextDpr(value) {
    const next = Number.isFinite(value) ? Math.max(1, value) : 1;
    if (next === textDpr) return;
    textDpr = next;
    for (const { image } of browserTextCache.values()) image.delete();
    browserTextCache.clear();
  }
  function syncSurface() {
    // The SDK draws in CSS pixels. CanvasKit needs a framebuffer sized in
    // physical pixels, including after the preview pane changes size.
    pixelRatio = (offscreen?.size.pixelRatio ?? window.devicePixelRatio) || 1;
    const width = Math.max(1, Math.round(el.clientWidth * pixelRatio));
    const height = Math.max(1, Math.round(el.clientHeight * pixelRatio));
    if (surface && width === el.width && height === el.height) return;
    surface?.delete();
    el.width = width;
    el.height = height;
    surface = CK.MakeOnScreenGLSurface(context, width, height, CK.ColorSpace.SRGB);
    if (!surface) throw new Error("CanvasKit: could not create a preview surface");
    canvas = surface.getCanvas();
  }
  syncSurface();
  const browserTextFontStack = [
    "-apple-system",
    "BlinkMacSystemFont",
    '"Segoe UI"',
    '"Helvetica Neue"',
    "Arial",
    '"Apple Color Emoji"',
    '"Segoe UI Emoji"',
    '"Noto Color Emoji"',
    '"PingFang SC"',
    '"PingFang TC"',
    '"Hiragino Sans"',
    '"Hiragino Kaku Gothic ProN"',
    '"Yu Gothic"',
    '"Yu Mincho"',
    '"Meiryo"',
    '"Apple SD Gothic Neo"',
    '"Malgun Gothic"',
    '"Noto Sans CJK SC"',
    '"Noto Sans CJK TC"',
    '"Noto Sans CJK JP"',
    '"Noto Sans CJK KR"',
    '"Kohinoor Devanagari"',
    '"Devanagari Sangam MN"',
    '"ITF Devanagari"',
    '"ITFDevanagari"',
    '"Mukta Mahee"',
    '"MuktaMahee"',
    '"Noto Sans Devanagari"',
    '"Nirmala UI"',
    '"Mangal"',
    '"SF Hebrew"',
    '"SFHebrew"',
    '"Arial Hebrew"',
    '"Geeza Pro"',
    '"Al Nile"',
    '"SF Georgian"',
    '"SFGeorgian"',
    '"Thonburi"',
    '"Sukhumvit Set"',
    '"SukhumvitSet"',
    '"Noto Sans Thai"',
    '"Noto Sans Thai UI"',
    '"Leelawadee UI"',
    '"Arial Unicode MS"',
    '"Noto Sans"',
    "sans-serif"
  ].join(", ");
  const hasCjk = (t) => {
    for (const ch of t) {
      const c = ch.codePointAt(0);
      if (c >= 11904 && c <= 40959 || c >= 44032 && c <= 55203 || c >= 65280 && c <= 65519 || c >= 12288 && c <= 12543) return true;
    }
    return false;
  };
  const hasSystemFallbackText = (t) => {
    for (const ch of t) {
      const c = ch.codePointAt(0);
      if (c > 127) return true;
    }
    return false;
  };
  const normalizedFamily = (family) => String(family || "").trim().toLowerCase();
  const familyIncludes = (family, parts) => {
    const f = normalizedFamily(family);
    return parts.some((part) => f.includes(part.toLowerCase()));
  };
  const isEmojiFamily = (family) => {
    const f = normalizedFamily(family);
    return f.includes("emoji") || f.includes("color symbol");
  };
  const isCjkFamily = (family) => {
    return familyIncludes(family, ["PingFang", "Hiragino Sans", "Hiragino Kaku Gothic", "Heiti", "STHeiti", "Songti", "Noto Sans CJK", "Noto Sans SC", "Noto Sans TC", "Noto Sans JP", "Noto Sans KR", "Source Han Sans", "Microsoft YaHei", "Microsoft JhengHei", "SimHei", "SimSun", "Yu Gothic", "Yu Mincho", "Meiryo", "Malgun Gothic", "AppleGothic", "Nanum Gothic", "Apple SD Gothic Neo", "Arial Unicode MS"]);
  };
  const isTextFallbackFamily = (family) => {
    return isEmojiFamily(family) || isCjkFamily(family) || familyIncludes(family, ["Arial", "Arial Unicode MS", "Helvetica Neue", "SF Pro", ".SF NS", "Segoe UI", "Segoe UI Historic", "Segoe UI Symbol", "Apple Symbols", "Noto Sans", "Kohinoor Devanagari", "Devanagari Sangam MN", "ITFDevanagari", "ITF Devanagari", "MuktaMahee", "Mukta Mahee", "Noto Sans Devanagari", "Nirmala UI", "Mangal", "SFGeorgian", "SF Georgian", "SFHebrew", "SF Hebrew", "Thonburi", "Sukhumvit", "Noto Sans Thai", "Leelawadee UI"]);
  };
  const isEmojiCp = (c) => c >= 126976 && c <= 129791 || c >= 9728 && c <= 10175 || c >= 11008 && c <= 11263 || c >= 127462 && c <= 127487;
  const isEmojiMod = (c) => c >= 65024 && c <= 65039 || c === 8205 || c === 8419 || c >= 127995 && c <= 127999;
  const segments = (t) => {
    const out = [];
    let cur = "", curEmoji = null;
    for (const ch of t) {
      const c = ch.codePointAt(0);
      const e = isEmojiMod(c) ? curEmoji === null ? false : curEmoji : isEmojiCp(c);
      if (curEmoji === null) {
        curEmoji = e;
        cur = ch;
      } else if (e === curEmoji) {
        cur += ch;
      } else {
        out.push({ text: cur, emoji: curEmoji });
        cur = ch;
        curEmoji = e;
      }
    }
    if (cur) out.push({ text: cur, emoji: curEmoji });
    return out;
  };
  const col = (r, g, b, a) => CK.Color4f(r, g, b, a);
  // Local patch: the WASM preview paints a fixed #1B1B1B page backdrop with
  // light grey dots on every theme. Drop both so the CSS canvas tint shows
  // through the whole preview surface, matching the design boards.
  const canvasTheme = () => {
    const explicit = document.documentElement.dataset.theme;
    if (explicit === "light" || explicit === "dark") return explicit;
    return matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
  };
  const nearColor = (value, target, epsilon = 0.01) => Math.abs(value - target) < epsilon;
  const isViewerBackdrop = (r, g, b, a, w, h) =>
    a === 1 && nearColor(r, 0.106) && nearColor(g, 0.106) && nearColor(b, 0.106) &&
    w > 400 && h > 400;
  const isViewerDot = (r, g, b, a, w, h) =>
    nearColor(r, 0.639) && nearColor(g, 0.639) && nearColor(b, 0.639) &&
    nearColor(a, 0.18) && w < 3 && h < 3;
  const isPaintStyle = (style) => Boolean(style && typeof style.value !== "undefined");
  const setPaintStyle = (paint, style) => {
    if (isPaintStyle(style)) paint.setStyle(style);
  };
  const fillPaint = (r, g, b, a) => {
    const p = new CK.Paint();
    p.setColor(col(r, g, b, a));
    p.setAntiAlias(true);
    setPaintStyle(p, CK.PaintStyle.Fill);
    return p;
  };
  const strokePaint = (r, g, b, a, w) => {
    const p = new CK.Paint();
    p.setColor(col(r, g, b, a));
    p.setAntiAlias(true);
    setPaintStyle(p, CK.PaintStyle.Stroke);
    p.setStrokeWidth(w);
    p.setStrokeCap(CK.StrokeCap.Round);
    p.setStrokeJoin(CK.StrokeJoin.Round);
    return p;
  };
  const browserTextFont = (sz, weight, italic) => `${italic ? "italic " : ""}${Math.max(100, Math.min(900, Math.round(weight || 400)))} ${Math.max(1, sz)}px ${browserTextFontStack}`;
  const shouldUseBrowserTextFallback = (_t, _emojiRun) => Boolean(browserTextCtx);
  const allSegmentsUseBrowserTextFallback = (segs) => segs.length > 0 && segs.every((seg) => shouldUseBrowserTextFallback(seg.text, seg.emoji));
  const browserTextMeasure = (t, sz, weight = 400, italic = false) => {
    if (!browserTextCtx) return 0;
    browserTextCtx.font = browserTextFont(sz, weight, italic);
    return browserTextCtx.measureText(t).width;
  };
  const browserTextImage = (t, sz, weight, italic, r, g, b, a) => {
    if (!browserTextCtx) return null;
    const ss = Math.max(1, textDpr);
    const key = [t, sz, weight, italic ? 1 : 0, r, g, b, a, ss].join("\n");
    if (browserTextCache.has(key)) return browserTextCache.get(key);
    const font = browserTextFont(sz, weight, italic);
    browserTextCtx.font = font;
    const metrics = browserTextCtx.measureText(t);
    const width = Math.max(1, Math.ceil(metrics.width + 4));
    const ascent = Math.ceil(metrics.actualBoundingBoxAscent || sz * 0.8);
    const descent = Math.ceil(metrics.actualBoundingBoxDescent || sz * 0.25);
    const baseline = ascent + 2;
    const height = Math.max(1, baseline + descent + 2);
    browserTextCanvas.width = Math.max(1, Math.ceil(width * ss));
    browserTextCanvas.height = Math.max(1, Math.ceil(height * ss));
    browserTextCtx.setTransform(ss, 0, 0, ss, 0, 0);
    browserTextCtx.clearRect(0, 0, width, height);
    browserTextCtx.font = font;
    browserTextCtx.textBaseline = "alphabetic";
    browserTextCtx.fillStyle = `rgba(${Math.round(r * 255)}, ${Math.round(g * 255)}, ${Math.round(b * 255)}, ${a})`;
    browserTextCtx.fillText(t, 2, baseline);
    browserTextCtx.setTransform(1, 0, 0, 1, 0, 0);
    const { width: pixelWidth, height: pixelHeight } = browserTextCanvas;
    const pixels = browserTextCtx.getImageData(0, 0, pixelWidth, pixelHeight).data;
    const image = CK.MakeImage({
      width: pixelWidth,
      height: pixelHeight,
      alphaType: CK.AlphaType.Unpremul,
      colorType: CK.ColorType.RGBA_8888,
      colorSpace: CK.ColorSpace.SRGB,
    }, pixels, pixelWidth * 4);
    if (!image) return null;
    const entry = { image, width: metrics.width, baseline, ss };
    browserTextCache.set(key, entry);
    if (browserTextCache.size > 512) {
      const firstKey = browserTextCache.keys().next().value;
      const old = browserTextCache.get(firstKey);
      if (old && old.image && old.image.delete) old.image.delete();
      browserTextCache.delete(firstKey);
    }
    return entry;
  };
  const drawBrowserText = (t, x, y, sz, weight, italic, r, g, b, a) => {
    const entry = browserTextImage(t, sz, weight, italic, r, g, b, a);
    if (!entry) return 0;
    canvas.save();
    canvas.translate(x - 2, y - entry.baseline);
    canvas.scale(1 / entry.ss, 1 / entry.ss);
    canvas.drawImageOptions(entry.image, 0, 0, CK.FilterMode.Linear, CK.MipmapMode.None);
    canvas.restore();
    return entry.width;
  };
  const shaderPaint = (shader) => {
    const p = new CK.Paint();
    p.setAntiAlias(true);
    setPaintStyle(p, CK.PaintStyle.Fill);
    p.setShader(shader);
    return p;
  };
  const firstStopColor = (stops, opacity) => stops.length >= 5 ? col(stops[1], stops[2], stops[3], stops[4] * opacity) : col(0, 0, 0, 0);
  const gradientStops = (stops, opacity) => {
    const colors = [];
    const offsets = [];
    for (let i = 0; i + 4 < stops.length; i += 5) {
      offsets.push(stops[i]);
      colors.push(col(stops[i + 1], stops[i + 2], stops[i + 3], stops[i + 4] * opacity));
    }
    return { colors, offsets };
  };
  const linearGradientPoints = (x, y, w, h, angleDeg) => {
    const rad = (angleDeg - 90) * Math.PI / 180;
    const cx = x + w / 2;
    const cy = y + h / 2;
    const dx = Math.cos(rad) * w / 2;
    const dy = Math.sin(rad) * h / 2;
    return { start: [cx - dx, cy - dy], end: [cx + dx, cy + dy] };
  };
  const fontCovers = (entry, text) => {
    if (!entry || !entry.tf || !text) return false;
    const cacheKey = entry.key + "\n" + text;
    if (coverageCache.has(cacheKey)) return coverageCache.get(cacheKey);
    const f = new CK.Font(entry.tf, 16);
    const ids = f.getGlyphIDs(text);
    const ok = ids.length > 0 && ids.every((id) => id !== 0);
    f.delete();
    coverageCache.set(cacheKey, ok);
    return ok;
  };
  const systemTypefaceFor = (t, emojiRun) => {
    const preferred = emojiRun ? systemTypefaces.filter((entry) => entry.emoji) : hasCjk(t) ? systemTypefaces.filter((entry) => entry.cjk) : hasSystemFallbackText(t) ? systemTypefaces.filter((entry) => entry.textFallback) : [];
    for (const entry of preferred) {
      if (fontCovers(entry, t)) return entry.tf;
    }
    if (!emojiRun && hasSystemFallbackText(t)) {
      for (const entry of systemTypefaces) {
        if (fontCovers(entry, t)) return entry.tf;
      }
    }
    return null;
  };
  const tfFor = (t, emojiRun) => systemTypefaceFor(t, emojiRun) || CK.Typeface.GetDefault();
  const runWidth = (f, s) => {
    const ids = f.getGlyphIDs(s);
    return f.getGlyphWidths(ids).reduce((a, v) => a + v, 0);
  };
  const GENERIC_FAMILIES = /* @__PURE__ */ new Set(["system-ui", "sans-serif", "serif", "monospace", "-apple-system"]);
  const primaryFamilyKey = (family) => {
    const first = String(family || "").split(",")[0].trim().replace(/^["']|["']$/g, "").trim();
    if (!first) return "";
    const key = first.toLowerCase();
    return GENERIC_FAMILIES.has(key) ? "" : key;
  };
  const familyTypeface = (family) => {
    const key = primaryFamilyKey(family);
    if (!key) return null;
    const entry = importedTypefaces.get(key);
    return entry ? entry.tf : null;
  };
  const importedFamilyFont = (tf, sz, italic) => {
    const f = new CK.Font(tf, sz);
    if (italic) f.setSkewX(-0.25);
    return f;
  };
  const importedCoverageSegments = (tf, sz, t) => {
    const cps = Array.from(t);
    if (cps.length === 0) return [];
    const f = new CK.Font(tf, sz);
    let ids = null;
    try {
      ids = f.getGlyphIDs(t);
    } catch (e) {
      ids = null;
    }
    f.delete();
    if (!ids || ids.length !== cps.length) return [{ text: t, imported: false }];
    const out = [];
    let cur = "";
    let curImported = null;
    for (let i = 0; i < cps.length; i++) {
      const imp = ids[i] !== 0;
      if (curImported === null) {
        curImported = imp;
        cur = cps[i];
      } else if (imp === curImported) {
        cur += cps[i];
      } else {
        out.push({ text: cur, imported: curImported });
        cur = cps[i];
        curImported = imp;
      }
    }
    if (cur) out.push({ text: cur, imported: curImported });
    return out;
  };
  const drawScriptRun = (t, x, y, sz, weight, italic, r, g, b, a) => {
    const segs = segments(t);
    if (segs.length === 0) return 0;
    if (allSegmentsUseBrowserTextFallback(segs)) {
      let cx2 = x;
      for (const seg of segs) cx2 += drawBrowserText(seg.text, cx2, y, sz, weight, italic, r, g, b, a);
      return cx2 - x;
    }
    const p = fillPaint(r, g, b, a);
    if (weight >= 600 && isPaintStyle(CK.PaintStyle.StrokeAndFill)) {
      setPaintStyle(p, CK.PaintStyle.StrokeAndFill);
      p.setStrokeWidth(sz * 0.06);
    }
    let cx = x;
    for (const seg of segs) {
      if (shouldUseBrowserTextFallback(seg.text, seg.emoji)) {
        cx += drawBrowserText(seg.text, cx, y, sz, weight, italic, r, g, b, a);
        continue;
      }
      const f = new CK.Font(tfFor(seg.text, seg.emoji), sz);
      if (italic && !seg.emoji) f.setSkewX(-0.25);
      canvas.drawText(seg.text, cx, y, p, f);
      cx += runWidth(f, seg.text);
      f.delete();
    }
    p.delete();
    return cx - x;
  };
  const pathIsFinite = (bounds) => bounds && bounds.length >= 4 && bounds.every((v) => Number.isFinite(v));
  const fitPathToRect = (path, x, y, w, h) => {
    if (!Number.isFinite(w) || !Number.isFinite(h) || w <= 0 || h <= 0) {
      path.transform(CK.Matrix.translated(x, y));
      return path;
    }
    const bounds = path.getBounds();
    if (!pathIsFinite(bounds)) {
      path.transform(CK.Matrix.translated(x, y));
      return path;
    }
    const nativeW = bounds[2] - bounds[0];
    const nativeH = bounds[3] - bounds[1];
    const sx = Math.abs(nativeW) > 0.01 ? w / nativeW : 1;
    const sy = Math.abs(nativeH) > 0.01 ? h / nativeH : 1;
    const tx = x - bounds[0] * sx;
    const ty = y - bounds[1] * sy;
    path.transform(CK.Matrix.multiply(CK.Matrix.translated(tx, ty), CK.Matrix.scaled(sx, sy)));
    return path;
  };
  const SVG_PATH_CACHE_CAP = 1024;
  const svgPathCache = /* @__PURE__ */ new Map();
  const cachedSvgPath = (d) => {
    let base = svgPathCache.get(d);
    if (!base) {
      base = CK.Path.MakeFromSVGString(d);
      if (!base) return null;
      if (svgPathCache.size >= SVG_PATH_CACHE_CAP) {
        for (const v of svgPathCache.values()) v.delete();
        svgPathCache.clear();
      }
      svgPathCache.set(d, base);
    }
    return base.copy();
  };
  return {
    beginFrame() {
      syncSurface();
      if (paints !== embedded?.paints) {
        disposeEmbeddedImages();
        paints = embedded?.paints;
      }
      setTextDpr(pixelRatio);
      while (canvas.getSaveCount() > 1) canvas.restore();
      canvas.save();
      canvas.scale(pixelRatio, pixelRatio);
    },
    endFrame() {
      while (canvas.getSaveCount() > 1) canvas.restore();
      surface.flush();
      offscreen?.onFrame();
    },
    clear(r, g, b, a) {
      // The SDK clears the canvas with an opaque black fill; map that to
      // transparent so the canvas tint shows through.
      if (r === 0 && g === 0 && b === 0 && a === 1) a = 0;
      canvas.clear(col(r, g, b, a));
    },
    fillRect(x, y, w, h, r, g, b, a) {
      if (drawEmbeddedImage(x, y, w, h, 0, r, g, b, a)) return;
      if (isViewerBackdrop(r, g, b, a, w, h)) return;
      const p = fillPaint(r, g, b, a);
      canvas.drawRect(CK.LTRBRect(x, y, x + w, y + h), p);
      p.delete();
    },
    strokeRect(x, y, w, h, r, g, b, a, sw) {
      const p = strokePaint(r, g, b, a, sw);
      canvas.drawRect(CK.LTRBRect(x, y, x + w, y + h), p);
      p.delete();
    },
    fillRoundRect(x, y, w, h, rad, r, g, b, a) {
      if (drawEmbeddedImage(x, y, w, h, rad, r, g, b, a)) return;
      const p = fillPaint(r, g, b, a);
      canvas.drawRRect(CK.RRectXY(CK.LTRBRect(x, y, x + w, y + h), rad, rad), p);
      p.delete();
    },
    strokeRoundRect(x, y, w, h, rad, r, g, b, a, sw) {
      const p = strokePaint(r, g, b, a, sw);
      canvas.drawRRect(CK.RRectXY(CK.LTRBRect(x, y, x + w, y + h), rad, rad), p);
      p.delete();
    },
    fillOval(x, y, w, h, r, g, b, a) {
      if (isViewerDot(r, g, b, a, w, h)) return;
      const p = fillPaint(r, g, b, a);
      canvas.drawOval(CK.LTRBRect(x, y, x + w, y + h), p);
      p.delete();
    },
    strokeOval(x, y, w, h, r, g, b, a, sw) {
      const p = strokePaint(r, g, b, a, sw);
      canvas.drawOval(CK.LTRBRect(x, y, x + w, y + h), p);
      p.delete();
    },
    strokeLine(x1, y1, x2, y2, r, g, b, a, sw) {
      const p = strokePaint(r, g, b, a, sw);
      canvas.drawLine(x1, y1, x2, y2, p);
      p.delete();
    },
    fillPolygon(pts, r, g, b, a) {
      const path = new CK.Path();
      path.moveTo(pts[0], pts[1]);
      for (let i = 2; i < pts.length; i += 2) path.lineTo(pts[i], pts[i + 1]);
      path.close();
      const p = fillPaint(r, g, b, a);
      canvas.drawPath(path, p);
      p.delete();
      path.delete();
    },
    // SVG path d-string scaled by `size/viewbox` and translated to (tx,ty).
    strokeSvgPath(d, tx, ty, scale, r, g, b, a, sw) {
      const path = cachedSvgPath(d);
      if (!path) return;
      const m = CK.Matrix.multiply(CK.Matrix.translated(tx, ty), CK.Matrix.scaled(scale, scale));
      path.transform(m);
      const p = strokePaint(r, g, b, a, sw);
      canvas.drawPath(path, p);
      p.delete();
      path.delete();
    },
    fillSvgPath(d, tx, ty, scale, evenOdd, r, g, b, a) {
      const path = cachedSvgPath(d);
      if (!path) return;
      if (evenOdd) path.setFillType(CK.FillType.EvenOdd);
      const m = CK.Matrix.multiply(CK.Matrix.translated(tx, ty), CK.Matrix.scaled(scale, scale));
      path.transform(m);
      const p = fillPaint(r, g, b, a);
      canvas.drawPath(path, p);
      p.delete();
      path.delete();
    },
    fillSvgPathInRect(d, x, y, w, h, evenOdd, r, g, b, a) {
      const path = cachedSvgPath(d);
      if (!path) return;
      if (evenOdd) path.setFillType(CK.FillType.EvenOdd);
      fitPathToRect(path, x, y, w, h);
      const p = fillPaint(r, g, b, a);
      canvas.drawPath(path, p);
      p.delete();
      path.delete();
    },
    strokeSvgPathInRect(d, x, y, w, h, r, g, b, a, sw) {
      const path = cachedSvgPath(d);
      if (!path) return;
      fitPathToRect(path, x, y, w, h);
      const p = strokePaint(r, g, b, a, sw);
      canvas.drawPath(path, p);
      p.delete();
      path.delete();
    },
    fillSvgPathInRectLinearGradient(d, x, y, w, h, evenOdd, stops, angleDeg, opacity) {
      const path = cachedSvgPath(d);
      if (!path) return;
      if (evenOdd) path.setFillType(CK.FillType.EvenOdd);
      fitPathToRect(path, x, y, w, h);
      const gs = gradientStops(stops, opacity);
      if (!gs.colors.length) {
        path.delete();
        return;
      }
      const points = linearGradientPoints(x, y, w, h, angleDeg);
      const shader = CK.Shader.MakeLinearGradient(points.start, points.end, gs.colors, gs.offsets, CK.TileMode.Clamp);
      const p = shader ? shaderPaint(shader) : fillPaint(...firstStopColor(stops, opacity));
      canvas.drawPath(path, p);
      p.delete();
      if (shader && shader.delete) shader.delete();
      path.delete();
    },
    fillSvgPathInRectRadialGradient(d, x, y, w, h, evenOdd, stops, cxFrac, cyFrac, radiusFrac, opacity) {
      const path = cachedSvgPath(d);
      if (!path) return;
      if (evenOdd) path.setFillType(CK.FillType.EvenOdd);
      fitPathToRect(path, x, y, w, h);
      const gs = gradientStops(stops, opacity);
      if (!gs.colors.length) {
        path.delete();
        return;
      }
      const center = [x + w * Math.max(0, Math.min(1, cxFrac)), y + h * Math.max(0, Math.min(1, cyFrac))];
      const radius = Math.max(0.01, Math.max(w, h) * Math.max(0, Math.min(1, radiusFrac)));
      const shader = CK.Shader.MakeRadialGradient(center, radius, gs.colors, gs.offsets, CK.TileMode.Clamp);
      const p = shader ? shaderPaint(shader) : fillPaint(...firstStopColor(stops, opacity));
      canvas.drawPath(path, p);
      p.delete();
      if (shader && shader.delete) shader.delete();
      path.delete();
    },
    fillInnerShadowSvgPath(d, x, y, w, h, evenOdd, offsetX, offsetY, blur, r, g, b, a) {
      const path = cachedSvgPath(d);
      if (!path) return;
      if (evenOdd) path.setFillType(CK.FillType.EvenOdd);
      fitPathToRect(path, x, y, w, h);
      const offsetPath = cachedSvgPath(d);
      if (!offsetPath) {
        path.delete();
        return;
      }
      if (evenOdd) offsetPath.setFillType(CK.FillType.EvenOdd);
      fitPathToRect(offsetPath, x, y, w, h);
      offsetPath.transform(CK.Matrix.translated(offsetX, offsetY));
      canvas.save();
      canvas.clipPath(path, CK.ClipOp.Intersect, true);
      canvas.saveLayer(null, CK.LTRBRect(x, y, x + w, y + h));
      const fill = fillPaint(r, g, b, a);
      canvas.drawPath(path, fill);
      const cut = fillPaint(0, 0, 0, 1);
      cut.setBlendMode(CK.BlendMode.DstOut);
      let mask = null;
      const sigma = blur * 0.5;
      if (sigma > 0 && CK.MaskFilter && CK.MaskFilter.MakeBlur) {
        mask = CK.MaskFilter.MakeBlur(CK.BlurStyle.Normal, sigma, false);
        if (mask) cut.setMaskFilter(mask);
      }
      canvas.drawPath(offsetPath, cut);
      cut.delete();
      if (mask && mask.delete) mask.delete();
      fill.delete();
      canvas.restore();
      canvas.restore();
      offsetPath.delete();
      path.delete();
    },
    drawText(t, family, x, y, sz, weight, italic, r, g, b, a) {
      if (!t) return;
      const importedTf = familyTypeface(family);
      const covSegs = importedTf ? importedCoverageSegments(importedTf, sz, t) : null;
      if (!covSegs || covSegs.length === 1 && !covSegs[0].imported) {
        drawScriptRun(t, x, y, sz, weight, italic, r, g, b, a);
        return;
      }
      const p = fillPaint(r, g, b, a);
      if (weight >= 600 && isPaintStyle(CK.PaintStyle.StrokeAndFill)) {
        setPaintStyle(p, CK.PaintStyle.StrokeAndFill);
        p.setStrokeWidth(sz * 0.06);
      }
      let cx = x;
      for (const seg of covSegs) {
        if (seg.imported) {
          const f = importedFamilyFont(importedTf, sz, italic);
          canvas.drawText(seg.text, cx, y, p, f);
          cx += runWidth(f, seg.text);
          f.delete();
        } else {
          cx += drawScriptRun(seg.text, cx, y, sz, weight, italic, r, g, b, a);
        }
      }
      p.delete();
    },
    measureText(t, sz) {
      return this.measureTextStyled(t, sz, 400, false);
    },
    measureTextFamilyStyled(t, family, sz, weight, italic) {
      const importedTf = familyTypeface(family);
      const covSegs = importedTf ? importedCoverageSegments(importedTf, sz, t) : null;
      if (!covSegs || covSegs.length === 1 && !covSegs[0].imported) {
        return this.measureTextStyled(t, sz, weight, italic);
      }
      let w = 0;
      for (const seg of covSegs) {
        if (seg.imported) {
          const f = importedFamilyFont(importedTf, sz, italic);
          w += runWidth(f, seg.text);
          f.delete();
        } else {
          w += this.measureTextStyled(seg.text, sz, weight, italic);
        }
      }
      return w;
    },
    measureTextStyled(t, sz, weight, italic) {
      let w = 0;
      for (const seg of segments(t)) {
        if (shouldUseBrowserTextFallback(seg.text, seg.emoji)) {
          w += browserTextMeasure(seg.text, sz, weight, italic);
          continue;
        }
        const f = new CK.Font(tfFor(seg.text, seg.emoji), sz);
        if (italic && !seg.emoji) f.setSkewX(-0.25);
        w += runWidth(f, seg.text);
        f.delete();
      }
      return w;
    },
    registerSystemFont(family, bytes) {
      const key = normalizedFamily(family);
      if (!key || systemTypefaceKeys.has(key)) return Boolean(key);
      const tf = CK.Typeface.MakeFreeTypeFaceFromData(copyBytes(bytes));
      if (!tf) return false;
      systemTypefaceKeys.add(key);
      systemTypefaces.push({
        key,
        family: String(family || ""),
        tf,
        cjk: isCjkFamily(family),
        emoji: isEmojiFamily(family),
        textFallback: isTextFallbackFamily(family)
      });
      coverageCache.clear();
      return true;
    },
    registerImportedFont(family, bytes) {
      const key = primaryFamilyKey(family);
      if (!key) return false;
      const tf = CK.Typeface.MakeFreeTypeFaceFromData(copyBytes(bytes));
      if (!tf) return false;
      const prev = importedTypefaces.get(key);
      if (prev && prev.tf && prev.tf.delete) prev.tf.delete();
      importedTypefaces.set(key, { tf, family: String(family || "") });
      coverageCache.clear();
      return true;
    },
    // (Fresh browser imports parse the family name in Rust via `ttf-parser` —
    // the vendored CanvasKit build exposes no family-name API — then register
    // through `registerImportedFont` above with the known family.)
    // The display names of every registered imported family, so the Rust snapshot
    // (which doesn't own the registry on web) can mirror the picker's Imported
    // group after every add / remove and at mount.
    importedFamilyList() {
      const out = [];
      for (const entry of importedTypefaces.values()) {
        if (entry && entry.family) out.push(entry.family);
      }
      return out;
    },
    removeImportedFont(family) {
      const key = primaryFamilyKey(family);
      if (!key) return;
      const entry = importedTypefaces.get(key);
      if (!entry) return;
      if (entry.tf && entry.tf.delete) entry.tf.delete();
      importedTypefaces.delete(key);
    },
    clipRect(x, y, w, h) {
      canvas.clipRect(CK.LTRBRect(x, y, x + w, y + h), CK.ClipOp.Intersect, true);
    },
    clipRoundRect(x, y, w, h, rad) {
      canvas.clipRRect(CK.RRectXY(CK.LTRBRect(x, y, x + w, y + h), rad, rad), CK.ClipOp.Intersect, true);
    },
    save() {
      canvas.save();
    },
    restore() {
      canvas.restore();
    },
    translate(x, y) {
      canvas.translate(x, y);
    },
    scale(sx, sy) {
      canvas.scale(sx, sy);
    },
    rotate(deg, px, py) {
      canvas.rotate(deg, px, py);
    },
    resize() {
      syncSurface();
    },
    // Set the device-pixel-ratio used to supersample the offscreen text raster.
    // Called from Rust on mount + every display resize so glyph bitmaps stay
    // crisp on HiDPI screens.
    setDpr(v) {
      setTextDpr(v);
    }
  };
}

// wasm/op_web_sdk.js
var Viewer = class {
  __destroy_into_raw() {
    const ptr = this.__wbg_ptr;
    this.__wbg_ptr = 0;
    ViewerFinalization.unregister(this);
    return ptr;
  }
  free() {
    const ptr = this.__destroy_into_raw();
    wasm.__wbg_viewer_free(ptr, 0);
  }
  /**
   * Index of the currently active (visible) page (0-based).
   * @returns {number}
   */
  active_page_index() {
    const ret = wasm.viewer_active_page_index(this.__wbg_ptr);
    return ret >>> 0;
  }
  /**
   * Attach a `<canvas>` element and start the rAF render loop.
   *
   * Reads the canvas's current pixel dimensions to set the logical viewport.
   * Subsequent calls to `mark_dirty()` (or an internal repaint trigger)
   * will cause a repaint on the next animation frame.
   *
   * If a previous rAF pump is running it is stopped before the new one
   * starts: clearing the `RENDER` thread-local slot causes the old pump to
   * self-terminate on its next tick, so only one pump is ever live.
   * @param {string} canvas_id
   * @returns {Promise<void>}
   */
  attach_canvas(canvas_id) {
    const ptr0 = passStringToWasm0(canvas_id, wasm.__wbindgen_export, wasm.__wbindgen_export2);
    const len0 = WASM_VECTOR_LEN;
    const ret = wasm.viewer_attach_canvas(this.__wbg_ptr, ptr0, len0);
    return takeObject(ret);
  }
  /**
   * Detach the CanvasKit backend, stopping the rAF loop.
   *
   * Safe to call when not attached — it is a no-op in that case.
   */
  detach() {
    wasm.viewer_detach(this.__wbg_ptr);
  }
  /**
   * Serialize the full loaded `PenDocument` to a JSON string.
   *
   * Returns `Ok("{}")` when no document has been loaded yet so callers always
   * receive valid JSON they can safely parse without null-checking.
   *
   * # Errors
   * Throws a JS exception if `serde_json` fails to serialize the document.
   * @returns {string}
   */
  document_json() {
    let deferred2_0;
    let deferred2_1;
    try {
      const retptr = wasm.__wbindgen_add_to_stack_pointer(-16);
      wasm.viewer_document_json(retptr, this.__wbg_ptr);
      var r0 = getDataViewMemory0().getInt32(retptr + 4 * 0, true);
      var r1 = getDataViewMemory0().getInt32(retptr + 4 * 1, true);
      var r2 = getDataViewMemory0().getInt32(retptr + 4 * 2, true);
      var r3 = getDataViewMemory0().getInt32(retptr + 4 * 3, true);
      var ptr1 = r0;
      var len1 = r1;
      if (r3) {
        ptr1 = 0;
        len1 = 0;
        throw takeObject(r2);
      }
      deferred2_0 = ptr1;
      deferred2_1 = len1;
      return getStringFromWasm0(ptr1, len1);
    } finally {
      wasm.__wbindgen_add_to_stack_pointer(16);
      wasm.__wbindgen_export4(deferred2_0, deferred2_1, 1);
    }
  }
  /**
   * Process a DOM `wheel` event from JS.
   *
   * When `ctrl_or_meta` is true (pinch-to-zoom or Ctrl+wheel) the event
   * zooms about `(cursor_x, cursor_y)` in canvas-local px. Otherwise it
   * pans by `(dx, dy)` CSS px (typical scroll or two-finger pan).
   *
   * After updating the viewport, the new state is pushed into the live
   * render state so the RAF pump picks it up on the next animation frame.
   * @param {number} dx
   * @param {number} dy
   * @param {boolean} ctrl_or_meta
   * @param {number} cursor_x
   * @param {number} cursor_y
   */
  forward_wheel(dx, dy, ctrl_or_meta, cursor_x, cursor_y) {
    wasm.viewer_forward_wheel(this.__wbg_ptr, dx, dy, ctrl_or_meta, cursor_x, cursor_y);
  }
  /**
   * Parse a canonical `.op` JSON string and render. Wraps `load` for JS.
   * @param {string} src
   */
  load_str(src) {
    try {
      const retptr = wasm.__wbindgen_add_to_stack_pointer(-16);
      const ptr0 = passStringToWasm0(src, wasm.__wbindgen_export, wasm.__wbindgen_export2);
      const len0 = WASM_VECTOR_LEN;
      wasm.viewer_load_str(retptr, this.__wbg_ptr, ptr0, len0);
      var r0 = getDataViewMemory0().getInt32(retptr + 4 * 0, true);
      var r1 = getDataViewMemory0().getInt32(retptr + 4 * 1, true);
      if (r1) {
        throw takeObject(r0);
      }
    } finally {
      wasm.__wbindgen_add_to_stack_pointer(16);
    }
  }
  /**
   * Mark the canvas dirty so the rAF pump issues a repaint on the next
   * animation frame.
   *
   * After calling `load_str()` call `push_scene()` (which also sets the
   * dirty flag) to update both the displayed scene and trigger a repaint.
   * `mark_dirty()` alone repaints the currently stored scene without
   * replacing it.
   */
  mark_dirty() {
    wasm.viewer_mark_dirty(this.__wbg_ptr);
  }
  /**
   * Construct an empty viewer (no document loaded yet).
   */
  constructor() {
    const ret = wasm.viewer_new();
    this.__wbg_ptr = ret >>> 0;
    ViewerFinalization.register(this, this.__wbg_ptr, this);
    return this;
  }
  /**
   * Number of pages in the loaded document.
   * Returns 0 when no document is loaded; at least 1 otherwise.
   * @returns {number}
   */
  page_count() {
    const ret = wasm.viewer_page_count(this.__wbg_ptr);
    return ret >>> 0;
  }
  /**
   * Serialize the pages array of the loaded document to a JSON string.
   *
   * The returned JSON always has the shape `[{id, name, children}, ...]`.
   *
   * - No document loaded → `Ok("[]")`.
   * - Document has an explicit `pages` array → serialize that array.
   * - Document has `pages: None` but non-empty `children` (single-page
   *   fallback) → return a synthetic single-element array wrapping those
   *   children under `{id: "default", name: "Page 1", children: [...]}`.
   * - Document has `pages: None` and empty `children` → `Ok("[]")`.
   *
   * # Errors
   * Throws a JS exception if `serde_json` fails to serialize the data.
   * @returns {string}
   */
  pages_json() {
    let deferred2_0;
    let deferred2_1;
    try {
      const retptr = wasm.__wbindgen_add_to_stack_pointer(-16);
      wasm.viewer_pages_json(retptr, this.__wbg_ptr);
      var r0 = getDataViewMemory0().getInt32(retptr + 4 * 0, true);
      var r1 = getDataViewMemory0().getInt32(retptr + 4 * 1, true);
      var r2 = getDataViewMemory0().getInt32(retptr + 4 * 2, true);
      var r3 = getDataViewMemory0().getInt32(retptr + 4 * 3, true);
      var ptr1 = r0;
      var len1 = r1;
      if (r3) {
        ptr1 = 0;
        len1 = 0;
        throw takeObject(r2);
      }
      deferred2_0 = ptr1;
      deferred2_1 = len1;
      return getStringFromWasm0(ptr1, len1);
    } finally {
      wasm.__wbindgen_add_to_stack_pointer(16);
      wasm.__wbindgen_export4(deferred2_0, deferred2_1, 1);
    }
  }
  /**
   * Push the viewer's current layout scene into the live render state and
   * mark the canvas dirty.
   *
   * Call this after `load_str()` to display the newly loaded document
   * without re-attaching the canvas. If no canvas is attached yet, this
   * is a no-op; the scene will be picked up automatically by the next
   * `attach_canvas` call via the `initial_scene` snapshot.
   */
  push_scene() {
    wasm.viewer_push_scene(this.__wbg_ptr);
  }
  /**
   * Set the pan/zoom state and push the update into the live render state.
   * @param {number} pan_x
   * @param {number} pan_y
   * @param {number} zoom
   */
  set_viewport(pan_x, pan_y, zoom) {
    wasm.viewer_set_viewport(this.__wbg_ptr, pan_x, pan_y, zoom);
  }
  /**
   * Serialize the current viewport (pan + zoom) to a JSON string.
   *
   * The returned object always contains `pan_x`, `pan_y`, and `zoom` fields.
   *
   * # Errors
   * Throws a JS exception if `serde_json` fails to serialize the viewport.
   * @returns {string}
   */
  viewport_json() {
    let deferred2_0;
    let deferred2_1;
    try {
      const retptr = wasm.__wbindgen_add_to_stack_pointer(-16);
      wasm.viewer_viewport_json(retptr, this.__wbg_ptr);
      var r0 = getDataViewMemory0().getInt32(retptr + 4 * 0, true);
      var r1 = getDataViewMemory0().getInt32(retptr + 4 * 1, true);
      var r2 = getDataViewMemory0().getInt32(retptr + 4 * 2, true);
      var r3 = getDataViewMemory0().getInt32(retptr + 4 * 3, true);
      var ptr1 = r0;
      var len1 = r1;
      if (r3) {
        ptr1 = 0;
        len1 = 0;
        throw takeObject(r2);
      }
      deferred2_0 = ptr1;
      deferred2_1 = len1;
      return getStringFromWasm0(ptr1, len1);
    } finally {
      wasm.__wbindgen_add_to_stack_pointer(16);
      wasm.__wbindgen_export4(deferred2_0, deferred2_1, 1);
    }
  }
  /**
   * Fit the active page's content into a `w × h` canvas (in CSS px).
   *
   * Computes the union AABB of all top-level nodes on the active page
   * (via `LayoutScene::content_bounds`), then calls `Viewport::fit_to`
   * to centre and scale the content within the canvas with a 40 px
   * padding margin. Updates `self.viewport` and pushes to the live render
   * state so the RAF pump picks up the new pan/zoom on the next frame.
   * A no-op when no scene is loaded or the page has no nodes with
   * positive size.
   * @param {number} w
   * @param {number} h
   */
  zoom_to_fit(w, h) {
    wasm.viewer_zoom_to_fit(this.__wbg_ptr, w, h);
  }
};
if (Symbol.dispose) Viewer.prototype[Symbol.dispose] = Viewer.prototype.free;
function _export(viewer, format) {
  try {
    const retptr = wasm.__wbindgen_add_to_stack_pointer(-16);
    _assertClass(viewer, Viewer);
    const ptr0 = passStringToWasm0(format, wasm.__wbindgen_export, wasm.__wbindgen_export2);
    const len0 = WASM_VECTOR_LEN;
    wasm._export(retptr, viewer.__wbg_ptr, ptr0, len0);
    var r0 = getDataViewMemory0().getInt32(retptr + 4 * 0, true);
    var r1 = getDataViewMemory0().getInt32(retptr + 4 * 1, true);
    var r2 = getDataViewMemory0().getInt32(retptr + 4 * 2, true);
    var r3 = getDataViewMemory0().getInt32(retptr + 4 * 3, true);
    if (r3) {
      throw takeObject(r2);
    }
    var v2 = getArrayU8FromWasm0(r0, r1).slice();
    wasm.__wbindgen_export4(r0, r1 * 1, 1);
    return v2;
  } finally {
    wasm.__wbindgen_add_to_stack_pointer(16);
  }
}
function __wbg_get_imports() {
  const import0 = {
    __proto__: null,
    __wbg___wbindgen_debug_string_dd5d2d07ce9e6c57: function(arg0, arg1) {
      const ret = debugString(getObject(arg1));
      const ptr1 = passStringToWasm0(ret, wasm.__wbindgen_export, wasm.__wbindgen_export2);
      const len1 = WASM_VECTOR_LEN;
      getDataViewMemory0().setInt32(arg0 + 4 * 1, len1, true);
      getDataViewMemory0().setInt32(arg0 + 4 * 0, ptr1, true);
    },
    __wbg___wbindgen_is_function_49868bde5eb1e745: function(arg0) {
      const ret = typeof getObject(arg0) === "function";
      return ret;
    },
    __wbg___wbindgen_is_undefined_c0cca72b82b86f4d: function(arg0) {
      const ret = getObject(arg0) === void 0;
      return ret;
    },
    __wbg___wbindgen_number_get_7579aab02a8a620c: function(arg0, arg1) {
      const obj = getObject(arg1);
      const ret = typeof obj === "number" ? obj : void 0;
      getDataViewMemory0().setFloat64(arg0 + 8 * 1, isLikeNone(ret) ? 0 : ret, true);
      getDataViewMemory0().setInt32(arg0 + 4 * 0, !isLikeNone(ret), true);
    },
    __wbg___wbindgen_string_get_914df97fcfa788f2: function(arg0, arg1) {
      const obj = getObject(arg1);
      const ret = typeof obj === "string" ? obj : void 0;
      var ptr1 = isLikeNone(ret) ? 0 : passStringToWasm0(ret, wasm.__wbindgen_export, wasm.__wbindgen_export2);
      var len1 = WASM_VECTOR_LEN;
      getDataViewMemory0().setInt32(arg0 + 4 * 1, len1, true);
      getDataViewMemory0().setInt32(arg0 + 4 * 0, ptr1, true);
    },
    __wbg___wbindgen_throw_81fc77679af83bc6: function(arg0, arg1) {
      throw new Error(getStringFromWasm0(arg0, arg1));
    },
    __wbg__wbg_cb_unref_3c3b4f651835fbcb: function(arg0) {
      getObject(arg0)._wbg_cb_unref();
    },
    __wbg_abort_3c898beafcffbe29: function() {
      return handleError(function(arg0) {
        getObject(arg0).abort();
      }, arguments);
    },
    __wbg_activeElement_41dff9147c0c1503: function(arg0) {
      const ret = getObject(arg0).activeElement;
      return isLikeNone(ret) ? 0 : addHeapObject(ret);
    },
    __wbg_addEventListener_83ef16da0995f634: function() {
      return handleError(function(arg0, arg1, arg2, arg3) {
        getObject(arg0).addEventListener(getStringFromWasm0(arg1, arg2), getObject(arg3));
      }, arguments);
    },
    __wbg_altKey_7a24c21194788eb1: function(arg0) {
      const ret = getObject(arg0).altKey;
      return ret;
    },
    __wbg_altKey_dac3f7f22baf3c82: function(arg0) {
      const ret = getObject(arg0).altKey;
      return ret;
    },
    __wbg_appendChild_8eab65de52dd0834: function() {
      return handleError(function(arg0, arg1) {
        const ret = getObject(arg0).appendChild(getObject(arg1));
        return addHeapObject(ret);
      }, arguments);
    },
    __wbg_apply_fa9bf5e5ce151732: function() {
      return handleError(function(arg0, arg1, arg2) {
        const ret = getObject(arg0).apply(getObject(arg1), getObject(arg2));
        return addHeapObject(ret);
      }, arguments);
    },
    __wbg_beginFrame_4e772b2cc3c4900c: function(arg0) {
      getObject(arg0).beginFrame();
    },
    __wbg_blur_2a28d7189bd9dbc7: function() {
      return handleError(function(arg0) {
        getObject(arg0).blur();
      }, arguments);
    },
    __wbg_body_401b41698e8b50fe: function(arg0) {
      const ret = getObject(arg0).body;
      return isLikeNone(ret) ? 0 : addHeapObject(ret);
    },
    __wbg_buffer_a77cc90da4bdb503: function(arg0) {
      const ret = getObject(arg0).buffer;
      return addHeapObject(ret);
    },
    __wbg_button_225d9d40d1b0539a: function(arg0) {
      const ret = getObject(arg0).button;
      return ret;
    },
    __wbg_call_7f2987183bb62793: function() {
      return handleError(function(arg0, arg1) {
        const ret = getObject(arg0).call(getObject(arg1));
        return addHeapObject(ret);
      }, arguments);
    },
    __wbg_call_d578befcc3145dee: function() {
      return handleError(function(arg0, arg1, arg2) {
        const ret = getObject(arg0).call(getObject(arg1), getObject(arg2));
        return addHeapObject(ret);
      }, arguments);
    },
    __wbg_clear_bb231c5b57c4cde6: function(arg0, arg1, arg2, arg3, arg4) {
      getObject(arg0).clear(arg1, arg2, arg3, arg4);
    },
    __wbg_click_71fd1ebdfba801e9: function(arg0) {
      getObject(arg0).click();
    },
    __wbg_clientHeight_5b2f0183d7cb8934: function(arg0) {
      const ret = getObject(arg0).clientHeight;
      return ret;
    },
    __wbg_clientWidth_c1c9f96f9f5da276: function(arg0) {
      const ret = getObject(arg0).clientWidth;
      return ret;
    },
    __wbg_clipRect_4e7b2d2ddc55b628: function(arg0, arg1, arg2, arg3, arg4) {
      getObject(arg0).clipRect(arg1, arg2, arg3, arg4);
    },
    __wbg_clipRoundRect_3322d02b5e088968: function(arg0, arg1, arg2, arg3, arg4, arg5) {
      getObject(arg0).clipRoundRect(arg1, arg2, arg3, arg4, arg5);
    },
    __wbg_clipboardData_e9e89b525c2a07ab: function(arg0) {
      const ret = getObject(arg0).clipboardData;
      return isLikeNone(ret) ? 0 : addHeapObject(ret);
    },
    __wbg_clipboard_949fe156c7f0644e: function(arg0) {
      const ret = getObject(arg0).clipboard;
      return addHeapObject(ret);
    },
    __wbg_code_463f6975ffd57a31: function(arg0, arg1) {
      const ret = getObject(arg1).code;
      const ptr1 = passStringToWasm0(ret, wasm.__wbindgen_export, wasm.__wbindgen_export2);
      const len1 = WASM_VECTOR_LEN;
      getDataViewMemory0().setInt32(arg0 + 4 * 1, len1, true);
      getDataViewMemory0().setInt32(arg0 + 4 * 0, ptr1, true);
    },
    __wbg_contains_211f324619de206c: function(arg0, arg1) {
      const ret = getObject(arg0).contains(getObject(arg1));
      return ret;
    },
    __wbg_createElement_8640e331213b402e: function() {
      return handleError(function(arg0, arg1, arg2) {
        const ret = getObject(arg0).createElement(getStringFromWasm0(arg1, arg2));
        return addHeapObject(ret);
      }, arguments);
    },
    __wbg_createObjectStore_11c03f9eac3c3672: function() {
      return handleError(function(arg0, arg1, arg2) {
        const ret = getObject(arg0).createObjectStore(getStringFromWasm0(arg1, arg2));
        return addHeapObject(ret);
      }, arguments);
    },
    __wbg_createObjectURL_470fa06cc4a9e8f0: function() {
      return handleError(function(arg0, arg1) {
        const ret = URL.createObjectURL(getObject(arg1));
        const ptr1 = passStringToWasm0(ret, wasm.__wbindgen_export, wasm.__wbindgen_export2);
        const len1 = WASM_VECTOR_LEN;
        getDataViewMemory0().setInt32(arg0 + 4 * 1, len1, true);
        getDataViewMemory0().setInt32(arg0 + 4 * 0, ptr1, true);
      }, arguments);
    },
    __wbg_ctrlKey_af896fa77d43a375: function(arg0) {
      const ret = getObject(arg0).ctrlKey;
      return ret;
    },
    __wbg_ctrlKey_dc8c7fcd63c26948: function(arg0) {
      const ret = getObject(arg0).ctrlKey;
      return ret;
    },
    __wbg_dataTransfer_994cf664bb1da77f: function(arg0) {
      const ret = getObject(arg0).dataTransfer;
      return isLikeNone(ret) ? 0 : addHeapObject(ret);
    },
    __wbg_data_31cbb395bfd6c6ce: function(arg0, arg1) {
      const ret = getObject(arg1).data;
      var ptr1 = isLikeNone(ret) ? 0 : passStringToWasm0(ret, wasm.__wbindgen_export, wasm.__wbindgen_export2);
      var len1 = WASM_VECTOR_LEN;
      getDataViewMemory0().setInt32(arg0 + 4 * 1, len1, true);
      getDataViewMemory0().setInt32(arg0 + 4 * 0, ptr1, true);
    },
    __wbg_delete_fc24bd7dfa57938e: function() {
      return handleError(function(arg0, arg1) {
        const ret = getObject(arg0).delete(getObject(arg1));
        return addHeapObject(ret);
      }, arguments);
    },
    __wbg_deltaX_6fd68d53fb18c3ea: function(arg0) {
      const ret = getObject(arg0).deltaX;
      return ret;
    },
    __wbg_deltaY_d67fb1a74cff23bc: function(arg0) {
      const ret = getObject(arg0).deltaY;
      return ret;
    },
    __wbg_devicePixelRatio_a0dc790882837272: function(arg0) {
      const ret = getObject(arg0).devicePixelRatio;
      return ret;
    },
    __wbg_documentElement_ed8459288599352b: function(arg0) {
      const ret = getObject(arg0).documentElement;
      return isLikeNone(ret) ? 0 : addHeapObject(ret);
    },
    __wbg_document_a28a21ae315de4ea: function(arg0) {
      const ret = getObject(arg0).document;
      return isLikeNone(ret) ? 0 : addHeapObject(ret);
    },
    __wbg_drawText_a389464fe409f8d1: function(arg0, arg1, arg2, arg3, arg4, arg5, arg6, arg7, arg8, arg9, arg10, arg11, arg12, arg13) {
      getObject(arg0).drawText(getStringFromWasm0(arg1, arg2), getStringFromWasm0(arg3, arg4), arg5, arg6, arg7, arg8, arg9 !== 0, arg10, arg11, arg12, arg13);
    },
    __wbg_endFrame_79929d37600dc960: function(arg0) {
      getObject(arg0).endFrame();
    },
    __wbg_error_38bec0a78dd8ded8: function(arg0) {
      console.error(getObject(arg0));
    },
    __wbg_error_a6fa202b58aa1cd3: function(arg0, arg1) {
      let deferred0_0;
      let deferred0_1;
      try {
        deferred0_0 = arg0;
        deferred0_1 = arg1;
        console.error(getStringFromWasm0(arg0, arg1));
      } finally {
        wasm.__wbindgen_export4(deferred0_0, deferred0_1, 1);
      }
    },
    __wbg_exitFullscreen_1a7bc02bd9964280: function(arg0) {
      getObject(arg0).exitFullscreen();
    },
    __wbg_files_49421c0860b80e49: function(arg0) {
      const ret = getObject(arg0).files;
      return isLikeNone(ret) ? 0 : addHeapObject(ret);
    },
    __wbg_files_becc181f99e4c14c: function(arg0) {
      const ret = getObject(arg0).files;
      return isLikeNone(ret) ? 0 : addHeapObject(ret);
    },
    __wbg_fillInnerShadowSvgPath_33ee0b1f75340e12: function(arg0, arg1, arg2, arg3, arg4, arg5, arg6, arg7, arg8, arg9, arg10, arg11, arg12, arg13, arg14) {
      getObject(arg0).fillInnerShadowSvgPath(getStringFromWasm0(arg1, arg2), arg3, arg4, arg5, arg6, arg7 !== 0, arg8, arg9, arg10, arg11, arg12, arg13, arg14);
    },
    __wbg_fillOval_89ccf566a604f877: function(arg0, arg1, arg2, arg3, arg4, arg5, arg6, arg7, arg8) {
      getObject(arg0).fillOval(arg1, arg2, arg3, arg4, arg5, arg6, arg7, arg8);
    },
    __wbg_fillPolygon_000d370035b87919: function(arg0, arg1, arg2, arg3, arg4, arg5, arg6) {
      getObject(arg0).fillPolygon(getArrayF32FromWasm0(arg1, arg2), arg3, arg4, arg5, arg6);
    },
    __wbg_fillRect_fd5c277950b1bb95: function(arg0, arg1, arg2, arg3, arg4, arg5, arg6, arg7, arg8) {
      getObject(arg0).fillRect(arg1, arg2, arg3, arg4, arg5, arg6, arg7, arg8);
    },
    __wbg_fillRoundRect_2c021be401d0cdf8: function(arg0, arg1, arg2, arg3, arg4, arg5, arg6, arg7, arg8, arg9) {
      getObject(arg0).fillRoundRect(arg1, arg2, arg3, arg4, arg5, arg6, arg7, arg8, arg9);
    },
    __wbg_fillSvgPathInRectLinearGradient_372f13ebf4d2002e: function(arg0, arg1, arg2, arg3, arg4, arg5, arg6, arg7, arg8, arg9, arg10, arg11) {
      getObject(arg0).fillSvgPathInRectLinearGradient(getStringFromWasm0(arg1, arg2), arg3, arg4, arg5, arg6, arg7 !== 0, getArrayF32FromWasm0(arg8, arg9), arg10, arg11);
    },
    __wbg_fillSvgPathInRectRadialGradient_5ff0995a0fdda3d1: function(arg0, arg1, arg2, arg3, arg4, arg5, arg6, arg7, arg8, arg9, arg10, arg11, arg12, arg13) {
      getObject(arg0).fillSvgPathInRectRadialGradient(getStringFromWasm0(arg1, arg2), arg3, arg4, arg5, arg6, arg7 !== 0, getArrayF32FromWasm0(arg8, arg9), arg10, arg11, arg12, arg13);
    },
    __wbg_fillSvgPathInRect_bac8d91efa6ee667: function(arg0, arg1, arg2, arg3, arg4, arg5, arg6, arg7, arg8, arg9, arg10, arg11) {
      getObject(arg0).fillSvgPathInRect(getStringFromWasm0(arg1, arg2), arg3, arg4, arg5, arg6, arg7 !== 0, arg8, arg9, arg10, arg11);
    },
    __wbg_fillSvgPath_8ab0d7708c3b853e: function(arg0, arg1, arg2, arg3, arg4, arg5, arg6, arg7, arg8, arg9, arg10) {
      getObject(arg0).fillSvgPath(getStringFromWasm0(arg1, arg2), arg3, arg4, arg5, arg6 !== 0, arg7, arg8, arg9, arg10);
    },
    __wbg_focus_93aead258d471c93: function() {
      return handleError(function(arg0) {
        getObject(arg0).focus();
      }, arguments);
    },
    __wbg_from_741da0f916ab74aa: function(arg0) {
      const ret = Array.from(getObject(arg0));
      return addHeapObject(ret);
    },
    __wbg_fullscreenElement_37b7ca09205826ec: function(arg0) {
      const ret = getObject(arg0).fullscreenElement;
      return isLikeNone(ret) ? 0 : addHeapObject(ret);
    },
    __wbg_getAll_19e833a015c08d39: function() {
      return handleError(function(arg0) {
        const ret = getObject(arg0).getAll();
        return addHeapObject(ret);
      }, arguments);
    },
    __wbg_getAttribute_7231384a7142ae08: function(arg0, arg1, arg2, arg3) {
      const ret = getObject(arg1).getAttribute(getStringFromWasm0(arg2, arg3));
      var ptr1 = isLikeNone(ret) ? 0 : passStringToWasm0(ret, wasm.__wbindgen_export, wasm.__wbindgen_export2);
      var len1 = WASM_VECTOR_LEN;
      getDataViewMemory0().setInt32(arg0 + 4 * 1, len1, true);
      getDataViewMemory0().setInt32(arg0 + 4 * 0, ptr1, true);
    },
    __wbg_getData_546274e368ce61dd: function() {
      return handleError(function(arg0, arg1, arg2, arg3) {
        const ret = getObject(arg1).getData(getStringFromWasm0(arg2, arg3));
        const ptr1 = passStringToWasm0(ret, wasm.__wbindgen_export, wasm.__wbindgen_export2);
        const len1 = WASM_VECTOR_LEN;
        getDataViewMemory0().setInt32(arg0 + 4 * 1, len1, true);
        getDataViewMemory0().setInt32(arg0 + 4 * 0, ptr1, true);
      }, arguments);
    },
    __wbg_getElementById_1a2b69d69d3a074f: function(arg0, arg1, arg2) {
      const ret = getObject(arg0).getElementById(getStringFromWasm0(arg1, arg2));
      return isLikeNone(ret) ? 0 : addHeapObject(ret);
    },
    __wbg_get_761e9cf5d605bcbd: function(arg0, arg1) {
      const ret = getObject(arg0)[arg1 >>> 0];
      return isLikeNone(ret) ? 0 : addHeapObject(ret);
    },
    __wbg_get_f96702c6245e4ef9: function() {
      return handleError(function(arg0, arg1) {
        const ret = Reflect.get(getObject(arg0), getObject(arg1));
        return addHeapObject(ret);
      }, arguments);
    },
    __wbg_get_unchecked_7d7babe32e9e6a54: function(arg0, arg1) {
      const ret = getObject(arg0)[arg1 >>> 0];
      return addHeapObject(ret);
    },
    __wbg_height_734034c3ff2654af: function(arg0) {
      const ret = getObject(arg0).height;
      return ret;
    },
    __wbg_importedFamilyList_5b7bd244f91e7a17: function(arg0, arg1) {
      const ret = getObject(arg1).importedFamilyList();
      const ptr1 = passArrayJsValueToWasm0(ret, wasm.__wbindgen_export);
      const len1 = WASM_VECTOR_LEN;
      getDataViewMemory0().setInt32(arg0 + 4 * 1, len1, true);
      getDataViewMemory0().setInt32(arg0 + 4 * 0, ptr1, true);
    },
    __wbg_indexedDB_af74cb6df65fa636: function() {
      return handleError(function(arg0) {
        const ret = getObject(arg0).indexedDB;
        return isLikeNone(ret) ? 0 : addHeapObject(ret);
      }, arguments);
    },
    __wbg_innerHeight_af403eb4a16face3: function() {
      return handleError(function(arg0) {
        const ret = getObject(arg0).innerHeight;
        return addHeapObject(ret);
      }, arguments);
    },
    __wbg_innerWidth_d8f82a528896a3dc: function() {
      return handleError(function(arg0) {
        const ret = getObject(arg0).innerWidth;
        return addHeapObject(ret);
      }, arguments);
    },
    __wbg_instanceof_ArrayBuffer_ff7c1337a5e3b33a: function(arg0) {
      let result;
      try {
        result = getObject(arg0) instanceof ArrayBuffer;
      } catch (_) {
        result = false;
      }
      const ret = result;
      return ret;
    },
    __wbg_instanceof_ClipboardEvent_b2ef61bb08c2eec0: function(arg0) {
      let result;
      try {
        result = getObject(arg0) instanceof ClipboardEvent;
      } catch (_) {
        result = false;
      }
      const ret = result;
      return ret;
    },
    __wbg_instanceof_CompositionEvent_9b2559aaca461b95: function(arg0) {
      let result;
      try {
        result = getObject(arg0) instanceof CompositionEvent;
      } catch (_) {
        result = false;
      }
      const ret = result;
      return ret;
    },
    __wbg_instanceof_DragEvent_9b25fc66e10443ca: function(arg0) {
      let result;
      try {
        result = getObject(arg0) instanceof DragEvent;
      } catch (_) {
        result = false;
      }
      const ret = result;
      return ret;
    },
    __wbg_instanceof_Element_c4784e8a9522e087: function(arg0) {
      let result;
      try {
        result = getObject(arg0) instanceof Element;
      } catch (_) {
        result = false;
      }
      const ret = result;
      return ret;
    },
    __wbg_instanceof_Event_a2d73641dd2554ef: function(arg0) {
      let result;
      try {
        result = getObject(arg0) instanceof Event;
      } catch (_) {
        result = false;
      }
      const ret = result;
      return ret;
    },
    __wbg_instanceof_FocusEvent_a3cf50ebe6bf16c8: function(arg0) {
      let result;
      try {
        result = getObject(arg0) instanceof FocusEvent;
      } catch (_) {
        result = false;
      }
      const ret = result;
      return ret;
    },
    __wbg_instanceof_HtmlAnchorElement_d244ac11562c8f69: function(arg0) {
      let result;
      try {
        result = getObject(arg0) instanceof HTMLAnchorElement;
      } catch (_) {
        result = false;
      }
      const ret = result;
      return ret;
    },
    __wbg_instanceof_HtmlCanvasElement_3cec11b30b0d54e4: function(arg0) {
      let result;
      try {
        result = getObject(arg0) === offscreen?.canvas || getObject(arg0) instanceof HTMLCanvasElement;
      } catch (_) {
        result = false;
      }
      const ret = result;
      return ret;
    },
    __wbg_instanceof_HtmlElement_43b8bbfdb4aaefd5: function(arg0) {
      let result;
      try {
        result = getObject(arg0) instanceof HTMLElement;
      } catch (_) {
        result = false;
      }
      const ret = result;
      return ret;
    },
    __wbg_instanceof_HtmlInputElement_ed700e6a857d360a: function(arg0) {
      let result;
      try {
        result = getObject(arg0) instanceof HTMLInputElement;
      } catch (_) {
        result = false;
      }
      const ret = result;
      return ret;
    },
    __wbg_instanceof_IdbDatabase_0af111edb4be95f4: function(arg0) {
      let result;
      try {
        result = getObject(arg0) instanceof IDBDatabase;
      } catch (_) {
        result = false;
      }
      const ret = result;
      return ret;
    },
    __wbg_instanceof_KeyboardEvent_bfc72098c45451b5: function(arg0) {
      let result;
      try {
        result = getObject(arg0) instanceof KeyboardEvent;
      } catch (_) {
        result = false;
      }
      const ret = result;
      return ret;
    },
    __wbg_instanceof_MouseEvent_23cca8fd62befe99: function(arg0) {
      let result;
      try {
        result = getObject(arg0) instanceof MouseEvent;
      } catch (_) {
        result = false;
      }
      const ret = result;
      return ret;
    },
    __wbg_instanceof_Node_10d74a7fbab313f7: function(arg0) {
      let result;
      try {
        result = getObject(arg0) instanceof Node;
      } catch (_) {
        result = false;
      }
      const ret = result;
      return ret;
    },
    __wbg_instanceof_Promise_95d523058012a13d: function(arg0) {
      let result;
      try {
        result = getObject(arg0) instanceof Promise;
      } catch (_) {
        result = false;
      }
      const ret = result;
      return ret;
    },
    __wbg_instanceof_Uint8Array_4b8da683deb25d72: function(arg0) {
      let result;
      try {
        result = getObject(arg0) instanceof Uint8Array;
      } catch (_) {
        result = false;
      }
      const ret = result;
      return ret;
    },
    __wbg_instanceof_WheelEvent_b5e0b343e7a477ff: function(arg0) {
      let result;
      try {
        result = getObject(arg0) instanceof WheelEvent;
      } catch (_) {
        result = false;
      }
      const ret = result;
      return ret;
    },
    __wbg_instanceof_Window_c0fee4c064502536: function(arg0) {
      let result;
      try {
        result = getObject(arg0) === offscreen?.window || getObject(arg0) instanceof Window;
      } catch (_) {
        result = false;
      }
      const ret = result;
      return ret;
    },
    __wbg_isComposing_926558e85c1322f5: function(arg0) {
      const ret = getObject(arg0).isComposing;
      return ret;
    },
    __wbg_key_7cfa20193d517a74: function(arg0, arg1) {
      const ret = getObject(arg1).key;
      const ptr1 = passStringToWasm0(ret, wasm.__wbindgen_export, wasm.__wbindgen_export2);
      const len1 = WASM_VECTOR_LEN;
      getDataViewMemory0().setInt32(arg0 + 4 * 1, len1, true);
      getDataViewMemory0().setInt32(arg0 + 4 * 0, ptr1, true);
    },
    __wbg_length_0c32cb8543c8e4c8: function(arg0) {
      const ret = getObject(arg0).length;
      return ret;
    },
    __wbg_length_2463cf44caac7a20: function(arg0) {
      const ret = getObject(arg0).length;
      return ret;
    },
    __wbg_length_6e821edde497a532: function(arg0) {
      const ret = getObject(arg0).length;
      return ret;
    },
    __wbg_location_91b3fdbca3c76d9e: function(arg0) {
      const ret = getObject(arg0).location;
      return addHeapObject(ret);
    },
    __wbg_measureTextFamilyStyled_aba052b08fb048db: function(arg0, arg1, arg2, arg3, arg4, arg5, arg6, arg7) {
      const ret = getObject(arg0).measureTextFamilyStyled(getStringFromWasm0(arg1, arg2), getStringFromWasm0(arg3, arg4), arg5, arg6, arg7 !== 0);
      return ret;
    },
    __wbg_measureTextStyled_ec859bc8447b2b59: function(arg0, arg1, arg2, arg3, arg4, arg5) {
      const ret = getObject(arg0).measureTextStyled(getStringFromWasm0(arg1, arg2), arg3, arg4, arg5 !== 0);
      return ret;
    },
    __wbg_metaKey_29a14f6b2fe9783e: function(arg0) {
      const ret = getObject(arg0).metaKey;
      return ret;
    },
    __wbg_metaKey_cabf24bec9d42077: function(arg0) {
      const ret = getObject(arg0).metaKey;
      return ret;
    },
    __wbg_name_c20e84db554b626b: function(arg0, arg1) {
      const ret = getObject(arg1).name;
      const ptr1 = passStringToWasm0(ret, wasm.__wbindgen_export, wasm.__wbindgen_export2);
      const len1 = WASM_VECTOR_LEN;
      getDataViewMemory0().setInt32(arg0 + 4 * 1, len1, true);
      getDataViewMemory0().setInt32(arg0 + 4 * 0, ptr1, true);
    },
    __wbg_navigator_9b09ea705d03d227: function(arg0) {
      const ret = getObject(arg0).navigator;
      return addHeapObject(ret);
    },
    __wbg_new_227d7c05414eb861: function() {
      const ret = new Error();
      return addHeapObject(ret);
    },
    __wbg_new_4f9fafbb3909af72: function() {
      const ret = new Object();
      return addHeapObject(ret);
    },
    __wbg_new_a560378ea1240b14: function(arg0) {
      const ret = new Uint8Array(getObject(arg0));
      return addHeapObject(ret);
    },
    __wbg_new_a5a447223ac6ad64: function() {
      return handleError(function() {
        const ret = new FileReader();
        return addHeapObject(ret);
      }, arguments);
    },
    __wbg_new_a5e0430825c0a22e: function() {
      return handleError(function() {
        const ret = new XMLHttpRequest();
        return addHeapObject(ret);
      }, arguments);
    },
    __wbg_new_f3c9df4f38f3f798: function() {
      const ret = new Array();
      return addHeapObject(ret);
    },
    __wbg_new_from_slice_2580ff33d0d10520: function(arg0, arg1) {
      const ret = new Uint8Array(getArrayU8FromWasm0(arg0, arg1));
      return addHeapObject(ret);
    },
    __wbg_new_typed_14d7cc391ce53d2c: function(arg0, arg1) {
      try {
        var state0 = { a: arg0, b: arg1 };
        var cb0 = (arg02, arg12) => {
          const a = state0.a;
          state0.a = 0;
          try {
            return __wasm_bindgen_func_elem_4093(a, state0.b, arg02, arg12);
          } finally {
            state0.a = a;
          }
        };
        const ret = new Promise(cb0);
        return addHeapObject(ret);
      } finally {
        state0.a = 0;
      }
    },
    __wbg_new_with_u8_array_sequence_and_options_0ea871c78d13a6d8: function() {
      return handleError(function(arg0, arg1) {
        const ret = new Blob(getObject(arg0), getObject(arg1));
        return addHeapObject(ret);
      }, arguments);
    },
    __wbg_now_2c44418ca0623664: function(arg0) {
      const ret = getObject(arg0).now();
      return ret;
    },
    __wbg_now_88621c9c9a4f3ffc: function() {
      const ret = Date.now();
      return ret;
    },
    __wbg_objectStore_3d4cade4416cd432: function() {
      return handleError(function(arg0, arg1, arg2) {
        const ret = getObject(arg0).objectStore(getStringFromWasm0(arg1, arg2));
        return addHeapObject(ret);
      }, arguments);
    },
    __wbg_of_cc32e7afcce5ea8e: function(arg0) {
      const ret = Array.of(getObject(arg0));
      return addHeapObject(ret);
    },
    __wbg_offsetX_d5506d9f2ef678c5: function(arg0) {
      const ret = getObject(arg0).offsetX;
      return ret;
    },
    __wbg_offsetY_d6793027eb77ac8b: function(arg0) {
      const ret = getObject(arg0).offsetY;
      return ret;
    },
    __wbg_opCkInit_90c4bc96afc8191a: function() {
      return handleError(function(arg0, arg1) {
        const ret = opCkInit(getStringFromWasm0(arg0, arg1));
        return addHeapObject(ret);
      }, arguments);
    },
    __wbg_open_4f8f9e5591a16b0c: function() {
      return handleError(function(arg0, arg1, arg2, arg3, arg4, arg5) {
        getObject(arg0).open(getStringFromWasm0(arg1, arg2), getStringFromWasm0(arg3, arg4), arg5 !== 0);
      }, arguments);
    },
    __wbg_open_a3e83bb9ce5c4f9d: function() {
      return handleError(function(arg0, arg1, arg2, arg3, arg4) {
        const ret = getObject(arg0).open(getStringFromWasm0(arg1, arg2), getStringFromWasm0(arg3, arg4));
        return isLikeNone(ret) ? 0 : addHeapObject(ret);
      }, arguments);
    },
    __wbg_open_ac04ec9d75d0eeaf: function() {
      return handleError(function(arg0, arg1, arg2, arg3) {
        const ret = getObject(arg0).open(getStringFromWasm0(arg1, arg2), arg3 >>> 0);
        return addHeapObject(ret);
      }, arguments);
    },
    __wbg_origin_068a8b12f26e8142: function() {
      return handleError(function(arg0, arg1) {
        const ret = getObject(arg1).origin;
        const ptr1 = passStringToWasm0(ret, wasm.__wbindgen_export, wasm.__wbindgen_export2);
        const len1 = WASM_VECTOR_LEN;
        getDataViewMemory0().setInt32(arg0 + 4 * 1, len1, true);
        getDataViewMemory0().setInt32(arg0 + 4 * 0, ptr1, true);
      }, arguments);
    },
    __wbg_ownerDocument_901ae68b3dc486e6: function(arg0) {
      const ret = getObject(arg0).ownerDocument;
      return isLikeNone(ret) ? 0 : addHeapObject(ret);
    },
    __wbg_parentNode_a27f2ea2dcc0a6f6: function(arg0) {
      const ret = getObject(arg0).parentNode;
      return isLikeNone(ret) ? 0 : addHeapObject(ret);
    },
    __wbg_pathname_40d21f6d8f0abeb3: function() {
      return handleError(function(arg0, arg1) {
        const ret = getObject(arg1).pathname;
        const ptr1 = passStringToWasm0(ret, wasm.__wbindgen_export, wasm.__wbindgen_export2);
        const len1 = WASM_VECTOR_LEN;
        getDataViewMemory0().setInt32(arg0 + 4 * 1, len1, true);
        getDataViewMemory0().setInt32(arg0 + 4 * 0, ptr1, true);
      }, arguments);
    },
    __wbg_performance_5ed3f6a3bbe36d0d: function(arg0) {
      const ret = getObject(arg0).performance;
      return isLikeNone(ret) ? 0 : addHeapObject(ret);
    },
    __wbg_preventDefault_9c72c03ba5e7d9c7: function(arg0) {
      getObject(arg0).preventDefault();
    },
    __wbg_prototypesetcall_3e05eb9545565046: function(arg0, arg1, arg2) {
      Uint8Array.prototype.set.call(getArrayU8FromWasm0(arg0, arg1), getObject(arg2));
    },
    __wbg_push_6bdbc990be5ac37b: function(arg0, arg1) {
      const ret = getObject(arg0).push(getObject(arg1));
      return ret;
    },
    __wbg_put_4485a4012273f7ef: function() {
      return handleError(function(arg0, arg1, arg2) {
        const ret = getObject(arg0).put(getObject(arg1), getObject(arg2));
        return addHeapObject(ret);
      }, arguments);
    },
    __wbg_queueMicrotask_abaf92f0bd4e80a4: function(arg0) {
      const ret = getObject(arg0).queueMicrotask;
      return addHeapObject(ret);
    },
    __wbg_queueMicrotask_df5a6dac26d818f3: function(arg0) {
      queueMicrotask(getObject(arg0));
    },
    __wbg_random_a72d453e63c9558c: function() {
      const ret = Math.random();
      return ret;
    },
    __wbg_readAsArrayBuffer_981694de4b45e06b: function() {
      return handleError(function(arg0, arg1) {
        getObject(arg0).readAsArrayBuffer(getObject(arg1));
      }, arguments);
    },
    __wbg_readAsDataURL_d65f5cb2b1b5bb4e: function() {
      return handleError(function(arg0, arg1) {
        getObject(arg0).readAsDataURL(getObject(arg1));
      }, arguments);
    },
    __wbg_readAsText_0490182eb6516cff: function() {
      return handleError(function(arg0, arg1) {
        getObject(arg0).readAsText(getObject(arg1));
      }, arguments);
    },
    __wbg_registerImportedFont_fc7a5640dd65d00c: function(arg0, arg1, arg2, arg3, arg4) {
      const ret = getObject(arg0).registerImportedFont(getStringFromWasm0(arg1, arg2), getArrayU8FromWasm0(arg3, arg4));
      return ret;
    },
    __wbg_registerSystemFont_a11a9448e110f90f: function(arg0, arg1, arg2, arg3, arg4) {
      const ret = getObject(arg0).registerSystemFont(getStringFromWasm0(arg1, arg2), getArrayU8FromWasm0(arg3, arg4));
      return ret;
    },
    __wbg_removeImportedFont_793a9e810142e076: function(arg0, arg1, arg2) {
      getObject(arg0).removeImportedFont(getStringFromWasm0(arg1, arg2));
    },
    __wbg_remove_b0ab1a7ea21cda2e: function(arg0) {
      getObject(arg0).remove();
    },
    __wbg_repeat_5e373a418414075e: function(arg0) {
      const ret = getObject(arg0).repeat;
      return ret;
    },
    __wbg_requestAnimationFrame_e1628778767f2bf2: function() {
      return handleError(function(arg0, arg1) {
        const ret = getObject(arg0).requestAnimationFrame(getObject(arg1));
        return ret;
      }, arguments);
    },
    __wbg_requestFullscreen_ebaa7f9811c74474: function() {
      return handleError(function(arg0) {
        getObject(arg0).requestFullscreen();
      }, arguments);
    },
    __wbg_resize_cc859c3e53f2965e: function(arg0, arg1, arg2) {
      getObject(arg0).resize(arg1 >>> 0, arg2 >>> 0);
    },
    __wbg_resolve_0a79de24e9d2267b: function(arg0) {
      const ret = Promise.resolve(getObject(arg0));
      return addHeapObject(ret);
    },
    __wbg_responseText_8bb8e9caf6d61f90: function() {
      return handleError(function(arg0, arg1) {
        const ret = getObject(arg1).responseText;
        var ptr1 = isLikeNone(ret) ? 0 : passStringToWasm0(ret, wasm.__wbindgen_export, wasm.__wbindgen_export2);
        var len1 = WASM_VECTOR_LEN;
        getDataViewMemory0().setInt32(arg0 + 4 * 1, len1, true);
        getDataViewMemory0().setInt32(arg0 + 4 * 0, ptr1, true);
      }, arguments);
    },
    __wbg_restore_395b1dca5ddcd1cd: function(arg0) {
      getObject(arg0).restore();
    },
    __wbg_result_452c1006fc727317: function() {
      return handleError(function(arg0) {
        const ret = getObject(arg0).result;
        return addHeapObject(ret);
      }, arguments);
    },
    __wbg_result_69b9c700f4d4f22f: function() {
      return handleError(function(arg0) {
        const ret = getObject(arg0).result;
        return addHeapObject(ret);
      }, arguments);
    },
    __wbg_revokeObjectURL_f164474640ca9d10: function() {
      return handleError(function(arg0, arg1) {
        URL.revokeObjectURL(getStringFromWasm0(arg0, arg1));
      }, arguments);
    },
    __wbg_rotate_045aa72e9a39c8da: function(arg0, arg1, arg2, arg3) {
      getObject(arg0).rotate(arg1, arg2, arg3);
    },
    __wbg_save_515b7c3909b4a089: function(arg0) {
      getObject(arg0).save();
    },
    __wbg_scale_89872e31a2e89e21: function(arg0, arg1, arg2) {
      getObject(arg0).scale(arg1, arg2);
    },
    __wbg_send_2887ae0cfe7429e1: function() {
      return handleError(function(arg0) {
        getObject(arg0).send();
      }, arguments);
    },
    __wbg_send_3e6b14f89a35f234: function() {
      return handleError(function(arg0, arg1, arg2) {
        getObject(arg0).send(arg1 === 0 ? void 0 : getStringFromWasm0(arg1, arg2));
      }, arguments);
    },
    __wbg_setAttribute_5799fb5befe29601: function() {
      return handleError(function(arg0, arg1, arg2, arg3, arg4) {
        getObject(arg0).setAttribute(getStringFromWasm0(arg1, arg2), getStringFromWasm0(arg3, arg4));
      }, arguments);
    },
    __wbg_setDpr_d000e3ee4f3b7c22: function(arg0, arg1) {
      getObject(arg0).setDpr(arg1);
    },
    __wbg_setInterval_c4aec6a23c1a36dc: function() {
      return handleError(function(arg0, arg1, arg2) {
        const ret = getObject(arg0).setInterval(getObject(arg1), arg2);
        return ret;
      }, arguments);
    },
    __wbg_setRequestHeader_fa8a5ad5046ea008: function() {
      return handleError(function(arg0, arg1, arg2, arg3, arg4) {
        getObject(arg0).setRequestHeader(getStringFromWasm0(arg1, arg2), getStringFromWasm0(arg3, arg4));
      }, arguments);
    },
    __wbg_set_8ee2d34facb8466e: function() {
      return handleError(function(arg0, arg1, arg2) {
        const ret = Reflect.set(getObject(arg0), getObject(arg1), getObject(arg2));
        return ret;
      }, arguments);
    },
    __wbg_set_accept_59891065e5b3f283: function(arg0, arg1, arg2) {
      getObject(arg0).accept = getStringFromWasm0(arg1, arg2);
    },
    __wbg_set_download_6fb6f1e8e782dd11: function(arg0, arg1, arg2) {
      getObject(arg0).download = getStringFromWasm0(arg1, arg2);
    },
    __wbg_set_height_26ab95ff99e2b620: function(arg0, arg1) {
      getObject(arg0).height = arg1 >>> 0;
    },
    __wbg_set_href_72e78ccb3b2c5988: function(arg0, arg1, arg2) {
      getObject(arg0).href = getStringFromWasm0(arg1, arg2);
    },
    __wbg_set_id_b1cffd0a170935f4: function(arg0, arg1, arg2) {
      getObject(arg0).id = getStringFromWasm0(arg1, arg2);
    },
    __wbg_set_innerHTML_7e29b346becaeb8b: function(arg0, arg1, arg2) {
      getObject(arg0).innerHTML = getStringFromWasm0(arg1, arg2);
    },
    __wbg_set_onerror_2b7dfa4e6dea4159: function(arg0, arg1) {
      getObject(arg0).onerror = getObject(arg1);
    },
    __wbg_set_onloadend_2b5da6bbbf476e3d: function(arg0, arg1) {
      getObject(arg0).onloadend = getObject(arg1);
    },
    __wbg_set_onloadend_5bfa74e64d899f6f: function(arg0, arg1) {
      getObject(arg0).onloadend = getObject(arg1);
    },
    __wbg_set_onprogress_8bb0f32b2a249122: function(arg0, arg1) {
      getObject(arg0).onprogress = getObject(arg1);
    },
    __wbg_set_onsuccess_f7e5b5cbed5008b1: function(arg0, arg1) {
      getObject(arg0).onsuccess = getObject(arg1);
    },
    __wbg_set_onupgradeneeded_d7e8e03a1999bf5d: function(arg0, arg1) {
      getObject(arg0).onupgradeneeded = getObject(arg1);
    },
    __wbg_set_timeout_79ad827015855894: function(arg0, arg1) {
      getObject(arg0).timeout = arg1 >>> 0;
    },
    __wbg_set_type_1c9054396ddd2edb: function(arg0, arg1, arg2) {
      getObject(arg0).type = getStringFromWasm0(arg1, arg2);
    },
    __wbg_set_type_ef754f25329c9096: function(arg0, arg1, arg2) {
      getObject(arg0).type = getStringFromWasm0(arg1, arg2);
    },
    __wbg_set_value_1e50ba479347b273: function(arg0, arg1, arg2) {
      getObject(arg0).value = getStringFromWasm0(arg1, arg2);
    },
    __wbg_set_width_81fa781e87b17891: function(arg0, arg1) {
      getObject(arg0).width = arg1 >>> 0;
    },
    __wbg_shiftKey_44bc0e4535e829c0: function(arg0) {
      const ret = getObject(arg0).shiftKey;
      return ret;
    },
    __wbg_shiftKey_4f414ec7c42beae6: function(arg0) {
      const ret = getObject(arg0).shiftKey;
      return ret;
    },
    __wbg_size_7306c9406e13bf29: function(arg0) {
      const ret = getObject(arg0).size;
      return ret;
    },
    __wbg_stack_3b0d974bbf31e44f: function(arg0, arg1) {
      const ret = getObject(arg1).stack;
      const ptr1 = passStringToWasm0(ret, wasm.__wbindgen_export, wasm.__wbindgen_export2);
      const len1 = WASM_VECTOR_LEN;
      getDataViewMemory0().setInt32(arg0 + 4 * 1, len1, true);
      getDataViewMemory0().setInt32(arg0 + 4 * 0, ptr1, true);
    },
    __wbg_static_accessor_GLOBAL_THIS_a1248013d790bf5f: function() {
      const ret = offscreen?.window ?? (typeof globalThis === "undefined" ? null : globalThis);
      return isLikeNone(ret) ? 0 : addHeapObject(ret);
    },
    __wbg_static_accessor_GLOBAL_f2e0f995a21329ff: function() {
      const ret = typeof global === "undefined" ? null : global;
      return isLikeNone(ret) ? 0 : addHeapObject(ret);
    },
    __wbg_static_accessor_SELF_24f78b6d23f286ea: function() {
      const ret = offscreen?.window ?? (typeof self === "undefined" ? null : self);
      return isLikeNone(ret) ? 0 : addHeapObject(ret);
    },
    __wbg_static_accessor_WINDOW_59fd959c540fe405: function() {
      const ret = offscreen?.window ?? (typeof window === "undefined" ? null : window);
      return isLikeNone(ret) ? 0 : addHeapObject(ret);
    },
    __wbg_status_3d7ac72c79ac1225: function() {
      return handleError(function(arg0) {
        const ret = getObject(arg0).status;
        return ret;
      }, arguments);
    },
    __wbg_strokeLine_e152c574116b4e65: function(arg0, arg1, arg2, arg3, arg4, arg5, arg6, arg7, arg8, arg9) {
      getObject(arg0).strokeLine(arg1, arg2, arg3, arg4, arg5, arg6, arg7, arg8, arg9);
    },
    __wbg_strokeOval_db894a2eedd8dab4: function(arg0, arg1, arg2, arg3, arg4, arg5, arg6, arg7, arg8, arg9) {
      getObject(arg0).strokeOval(arg1, arg2, arg3, arg4, arg5, arg6, arg7, arg8, arg9);
    },
    __wbg_strokeRect_d8c2e51be424f439: function(arg0, arg1, arg2, arg3, arg4, arg5, arg6, arg7, arg8, arg9) {
      getObject(arg0).strokeRect(arg1, arg2, arg3, arg4, arg5, arg6, arg7, arg8, arg9);
    },
    __wbg_strokeRoundRect_c71d037357719632: function(arg0, arg1, arg2, arg3, arg4, arg5, arg6, arg7, arg8, arg9, arg10) {
      getObject(arg0).strokeRoundRect(arg1, arg2, arg3, arg4, arg5, arg6, arg7, arg8, arg9, arg10);
    },
    __wbg_strokeSvgPathInRect_4a703b4b5a37e12e: function(arg0, arg1, arg2, arg3, arg4, arg5, arg6, arg7, arg8, arg9, arg10, arg11) {
      getObject(arg0).strokeSvgPathInRect(getStringFromWasm0(arg1, arg2), arg3, arg4, arg5, arg6, arg7, arg8, arg9, arg10, arg11);
    },
    __wbg_strokeSvgPath_dcf91156415c200d: function(arg0, arg1, arg2, arg3, arg4, arg5, arg6, arg7, arg8, arg9, arg10) {
      getObject(arg0).strokeSvgPath(getStringFromWasm0(arg1, arg2), arg3, arg4, arg5, arg6, arg7, arg8, arg9, arg10);
    },
    __wbg_target_732d56b173b7e87c: function(arg0) {
      const ret = getObject(arg0).target;
      return isLikeNone(ret) ? 0 : addHeapObject(ret);
    },
    __wbg_then_00eed3ac0b8e82cb: function(arg0, arg1, arg2) {
      const ret = getObject(arg0).then(getObject(arg1), getObject(arg2));
      return addHeapObject(ret);
    },
    __wbg_then_479d77cb064907ee: function(arg0, arg1, arg2) {
      const ret = getObject(arg0).then(getObject(arg1), getObject(arg2));
      return addHeapObject(ret);
    },
    __wbg_then_a0c8db0381c8994c: function(arg0, arg1) {
      const ret = getObject(arg0).then(getObject(arg1));
      return addHeapObject(ret);
    },
    __wbg_transaction_16a3adcdaf3724fd: function() {
      return handleError(function(arg0, arg1, arg2) {
        const ret = getObject(arg0).transaction(getStringFromWasm0(arg1, arg2));
        return addHeapObject(ret);
      }, arguments);
    },
    __wbg_transaction_f909284bfed41115: function() {
      return handleError(function(arg0, arg1, arg2, arg3) {
        const ret = getObject(arg0).transaction(getStringFromWasm0(arg1, arg2), __wbindgen_enum_IdbTransactionMode[arg3]);
        return addHeapObject(ret);
      }, arguments);
    },
    __wbg_translate_27c3a75db3642335: function(arg0, arg1, arg2) {
      getObject(arg0).translate(arg1, arg2);
    },
    __wbg_warn_2b0a27f629a4bb1e: function(arg0) {
      console.warn(getObject(arg0));
    },
    __wbg_width_80cea93fc7f63070: function(arg0) {
      const ret = getObject(arg0).width;
      return ret;
    },
    __wbg_writeText_622762687282c553: function(arg0, arg1, arg2) {
      const ret = getObject(arg0).writeText(getStringFromWasm0(arg1, arg2));
      return addHeapObject(ret);
    },
    __wbindgen_cast_0000000000000001: function(arg0, arg1) {
      const ret = makeMutClosure(arg0, arg1, __wasm_bindgen_func_elem_4066);
      return addHeapObject(ret);
    },
    __wbindgen_cast_0000000000000002: function(arg0, arg1) {
      const ret = makeMutClosure(arg0, arg1, __wasm_bindgen_func_elem_1082);
      return addHeapObject(ret);
    },
    __wbindgen_cast_0000000000000003: function(arg0, arg1) {
      const ret = makeMutClosure(arg0, arg1, __wasm_bindgen_func_elem_1082_2);
      return addHeapObject(ret);
    },
    __wbindgen_cast_0000000000000004: function(arg0, arg1) {
      const ret = makeMutClosure(arg0, arg1, __wasm_bindgen_func_elem_1083);
      return addHeapObject(ret);
    },
    __wbindgen_cast_0000000000000005: function(arg0, arg1) {
      const ret = getStringFromWasm0(arg0, arg1);
      return addHeapObject(ret);
    },
    __wbindgen_object_clone_ref: function(arg0) {
      const ret = getObject(arg0);
      return addHeapObject(ret);
    },
    __wbindgen_object_drop_ref: function(arg0) {
      takeObject(arg0);
    }
  };
  return {
    __proto__: null,
    "./op_web_sdk_bg.js": import0
  };
}
function __wasm_bindgen_func_elem_1083(arg0, arg1) {
  wasm.__wasm_bindgen_func_elem_1083(arg0, arg1);
}
function __wasm_bindgen_func_elem_1082(arg0, arg1, arg2) {
  wasm.__wasm_bindgen_func_elem_1082(arg0, arg1, addHeapObject(arg2));
}
function __wasm_bindgen_func_elem_1082_2(arg0, arg1, arg2) {
  wasm.__wasm_bindgen_func_elem_1082_2(arg0, arg1, addHeapObject(arg2));
}
function __wasm_bindgen_func_elem_4066(arg0, arg1, arg2) {
  try {
    const retptr = wasm.__wbindgen_add_to_stack_pointer(-16);
    wasm.__wasm_bindgen_func_elem_4066(retptr, arg0, arg1, addHeapObject(arg2));
    var r0 = getDataViewMemory0().getInt32(retptr + 4 * 0, true);
    var r1 = getDataViewMemory0().getInt32(retptr + 4 * 1, true);
    if (r1) {
      throw takeObject(r0);
    }
  } finally {
    wasm.__wbindgen_add_to_stack_pointer(16);
  }
}
function __wasm_bindgen_func_elem_4093(arg0, arg1, arg2, arg3) {
  wasm.__wasm_bindgen_func_elem_4093(arg0, arg1, addHeapObject(arg2), addHeapObject(arg3));
}
var __wbindgen_enum_IdbTransactionMode = ["readonly", "readwrite", "versionchange", "readwriteflush", "cleanup"];
var ViewerFinalization = typeof FinalizationRegistry === "undefined" ? { register: () => {
}, unregister: () => {
} } : new FinalizationRegistry((ptr) => wasm.__wbg_viewer_free(ptr >>> 0, 1));
function addHeapObject(obj) {
  if (heap_next === heap.length) heap.push(heap.length + 1);
  const idx = heap_next;
  heap_next = heap[idx];
  heap[idx] = obj;
  return idx;
}
function _assertClass(instance, klass) {
  if (!(instance instanceof klass)) {
    throw new Error(`expected instance of ${klass.name}`);
  }
}
var CLOSURE_DTORS = typeof FinalizationRegistry === "undefined" ? { register: () => {
}, unregister: () => {
} } : new FinalizationRegistry((state) => wasm.__wbindgen_export5(state.a, state.b));
function debugString(val) {
  const type = typeof val;
  if (type == "number" || type == "boolean" || val == null) {
    return `${val}`;
  }
  if (type == "string") {
    return `"${val}"`;
  }
  if (type == "symbol") {
    const description = val.description;
    if (description == null) {
      return "Symbol";
    } else {
      return `Symbol(${description})`;
    }
  }
  if (type == "function") {
    const name = val.name;
    if (typeof name == "string" && name.length > 0) {
      return `Function(${name})`;
    } else {
      return "Function";
    }
  }
  if (Array.isArray(val)) {
    const length = val.length;
    let debug = "[";
    if (length > 0) {
      debug += debugString(val[0]);
    }
    for (let i = 1; i < length; i++) {
      debug += ", " + debugString(val[i]);
    }
    debug += "]";
    return debug;
  }
  const builtInMatches = /\[object ([^\]]+)\]/.exec(toString.call(val));
  let className;
  if (builtInMatches && builtInMatches.length > 1) {
    className = builtInMatches[1];
  } else {
    return toString.call(val);
  }
  if (className == "Object") {
    try {
      return "Object(" + JSON.stringify(val) + ")";
    } catch (_) {
      return "Object";
    }
  }
  if (val instanceof Error) {
    return `${val.name}: ${val.message}
${val.stack}`;
  }
  return className;
}
function dropObject(idx) {
  if (idx < 1028) return;
  heap[idx] = heap_next;
  heap_next = idx;
}
function getArrayF32FromWasm0(ptr, len) {
  ptr = ptr >>> 0;
  return getFloat32ArrayMemory0().subarray(ptr / 4, ptr / 4 + len);
}
function getArrayU8FromWasm0(ptr, len) {
  ptr = ptr >>> 0;
  return getUint8ArrayMemory0().subarray(ptr / 1, ptr / 1 + len);
}
var cachedDataViewMemory0 = null;
function getDataViewMemory0() {
  if (cachedDataViewMemory0 === null || cachedDataViewMemory0.buffer.detached === true || cachedDataViewMemory0.buffer.detached === void 0 && cachedDataViewMemory0.buffer !== wasm.memory.buffer) {
    cachedDataViewMemory0 = new DataView(wasm.memory.buffer);
  }
  return cachedDataViewMemory0;
}
var cachedFloat32ArrayMemory0 = null;
function getFloat32ArrayMemory0() {
  if (cachedFloat32ArrayMemory0 === null || cachedFloat32ArrayMemory0.byteLength === 0) {
    cachedFloat32ArrayMemory0 = new Float32Array(wasm.memory.buffer);
  }
  return cachedFloat32ArrayMemory0;
}
function getStringFromWasm0(ptr, len) {
  ptr = ptr >>> 0;
  return decodeText(ptr, len);
}
var cachedUint8ArrayMemory0 = null;
function getUint8ArrayMemory0() {
  if (cachedUint8ArrayMemory0 === null || cachedUint8ArrayMemory0.byteLength === 0) {
    cachedUint8ArrayMemory0 = new Uint8Array(wasm.memory.buffer);
  }
  return cachedUint8ArrayMemory0;
}
function getObject(idx) {
  return heap[idx];
}
function handleError(f, args) {
  try {
    return f.apply(this, args);
  } catch (e) {
    wasm.__wbindgen_export3(addHeapObject(e));
  }
}
var heap = new Array(1024).fill(void 0);
heap.push(void 0, null, true, false);
var heap_next = heap.length;
function isLikeNone(x) {
  return x === void 0 || x === null;
}
function makeMutClosure(arg0, arg1, f) {
  const state = { a: arg0, b: arg1, cnt: 1 };
  const real = (...args) => {
    state.cnt++;
    const a = state.a;
    state.a = 0;
    try {
      return f(a, state.b, ...args);
    } finally {
      state.a = a;
      real._wbg_cb_unref();
    }
  };
  real._wbg_cb_unref = () => {
    if (--state.cnt === 0) {
      wasm.__wbindgen_export5(state.a, state.b);
      state.a = 0;
      CLOSURE_DTORS.unregister(state);
    }
  };
  CLOSURE_DTORS.register(real, state, state);
  return real;
}
function passArrayJsValueToWasm0(array, malloc) {
  const ptr = malloc(array.length * 4, 4) >>> 0;
  const mem = getDataViewMemory0();
  for (let i = 0; i < array.length; i++) {
    mem.setUint32(ptr + 4 * i, addHeapObject(array[i]), true);
  }
  WASM_VECTOR_LEN = array.length;
  return ptr;
}
function passStringToWasm0(arg, malloc, realloc) {
  if (realloc === void 0) {
    const buf = cachedTextEncoder.encode(arg);
    const ptr2 = malloc(buf.length, 1) >>> 0;
    getUint8ArrayMemory0().subarray(ptr2, ptr2 + buf.length).set(buf);
    WASM_VECTOR_LEN = buf.length;
    return ptr2;
  }
  let len = arg.length;
  let ptr = malloc(len, 1) >>> 0;
  const mem = getUint8ArrayMemory0();
  let offset = 0;
  for (; offset < len; offset++) {
    const code = arg.charCodeAt(offset);
    if (code > 127) break;
    mem[ptr + offset] = code;
  }
  if (offset !== len) {
    if (offset !== 0) {
      arg = arg.slice(offset);
    }
    ptr = realloc(ptr, len, len = offset + arg.length * 3, 1) >>> 0;
    const view = getUint8ArrayMemory0().subarray(ptr + offset, ptr + len);
    const ret = cachedTextEncoder.encodeInto(arg, view);
    offset += ret.written;
    ptr = realloc(ptr, len, offset, 1) >>> 0;
  }
  WASM_VECTOR_LEN = offset;
  return ptr;
}
function takeObject(idx) {
  const ret = getObject(idx);
  dropObject(idx);
  return ret;
}
var cachedTextDecoder = new TextDecoder("utf-8", { ignoreBOM: true, fatal: true });
cachedTextDecoder.decode();
var MAX_SAFARI_DECODE_BYTES = 2146435072;
var numBytesDecoded = 0;
function decodeText(ptr, len) {
  numBytesDecoded += len;
  if (numBytesDecoded >= MAX_SAFARI_DECODE_BYTES) {
    cachedTextDecoder = new TextDecoder("utf-8", { ignoreBOM: true, fatal: true });
    cachedTextDecoder.decode();
    numBytesDecoded = len;
  }
  return cachedTextDecoder.decode(getUint8ArrayMemory0().subarray(ptr, ptr + len));
}
var cachedTextEncoder = new TextEncoder();
if (!("encodeInto" in cachedTextEncoder)) {
  cachedTextEncoder.encodeInto = function(arg, view) {
    const buf = cachedTextEncoder.encode(arg);
    view.set(buf);
    return {
      read: arg.length,
      written: buf.length
    };
  };
}
var WASM_VECTOR_LEN = 0;
var wasmModule;
var wasm;
function __wbg_finalize_init(instance, module) {
  wasm = instance.exports;
  wasmModule = module;
  cachedDataViewMemory0 = null;
  cachedFloat32ArrayMemory0 = null;
  cachedUint8ArrayMemory0 = null;
  return wasm;
}
async function __wbg_load(module, imports) {
  if (typeof Response === "function" && module instanceof Response) {
    if (typeof WebAssembly.instantiateStreaming === "function") {
      try {
        return await WebAssembly.instantiateStreaming(module, imports);
      } catch (e) {
        const validResponse = module.ok && expectedResponseType(module.type);
        if (validResponse && module.headers.get("Content-Type") !== "application/wasm") {
          console.warn("`WebAssembly.instantiateStreaming` failed because your server does not serve Wasm with `application/wasm` MIME type. Falling back to `WebAssembly.instantiate` which is slower. Original error:\n", e);
        } else {
          throw e;
        }
      }
    }
    const bytes = await module.arrayBuffer();
    return await WebAssembly.instantiate(bytes, imports);
  } else {
    const instance = await WebAssembly.instantiate(module, imports);
    if (instance instanceof WebAssembly.Instance) {
      return { instance, module };
    } else {
      return instance;
    }
  }
  function expectedResponseType(type) {
    switch (type) {
      case "basic":
      case "cors":
      case "default":
        return true;
    }
    return false;
  }
}
async function __wbg_init(module_or_path) {
  if (wasm !== void 0) return wasm;
  if (module_or_path !== void 0) {
    if (Object.getPrototypeOf(module_or_path) === Object.prototype) {
      ({ module_or_path } = module_or_path);
    } else {
      console.warn("using deprecated parameters for the initialization function; pass a single object instead");
    }
  }
  if (module_or_path === void 0) {
    module_or_path = new URL("op_web_sdk_bg.wasm", import.meta.url);
  }
  const imports = __wbg_get_imports();
  if (typeof module_or_path === "string" || typeof Request === "function" && module_or_path instanceof Request || typeof URL === "function" && module_or_path instanceof URL) {
    module_or_path = fetch(module_or_path);
  }
  const { instance, module } = await __wbg_load(await module_or_path, imports);
  return __wbg_finalize_init(instance, module);
}

// src/wasm.ts
var started = null;
async function ensureWasm(url) {
  if (!started) started = __wbg_init(url ? { module_or_path: url } : void 0);
  await started;
}

// src/events.ts
var Emitter = class {
  map = /* @__PURE__ */ new Map();
  /** Subscribe to an event. Returns an unsubscribe function. */
  on(e, cb) {
    let set = this.map.get(e);
    if (!set) {
      set = /* @__PURE__ */ new Set();
      this.map.set(e, set);
    }
    set.add(cb);
    return () => this.off(e, cb);
  }
  /** Unsubscribe a specific callback from an event. */
  off(e, cb) {
    this.map.get(e)?.delete(cb);
  }
  /** Fire all listeners registered for the given event. */
  emit(e) {
    this.map.get(e)?.forEach((cb) => cb());
  }
  /** Remove all listeners for all events. */
  clear() {
    this.map.clear();
  }
};

// src/viewer.ts
var canvasSeq = 0;
function ensureCanvasId(canvas) {
  if (!canvas.id) canvas.id = `op-web-sdk-canvas-${++canvasSeq}`;
  return canvas.id;
}
function toText(src) {
  return typeof src === "string" ? src : new TextDecoder().decode(src);
}
var OpViewer = class {
  /** @internal */
  constructor(inner, canvasId = null) {
    this.inner = inner;
    this.canvasId = canvasId;
    this.embeddedImages = {};
  }
  inner;
  emitter = new Emitter();
  destroyed = false;
  /** Throw if the viewer has already been destroyed. */
  assertLive() {
    if (this.destroyed) throw new Error("op-web-sdk: viewer has been destroyed");
  }
  /** Subscribe to a viewer event. Returns an unsubscribe function. */
  on(event, cb) {
    return this.emitter.on(event, cb);
  }
  /** Unsubscribe a specific callback from a viewer event. */
  off(event, cb) {
    this.emitter.off(event, cb);
  }
  /** @internal Fire an event — used by createViewer for wheel-driven viewport changes. */
  emit(event) {
    this.emitter.emit(event);
  }
  /** Load (or reload) a document from a JSON string or binary blob. */
  load(src) {
    this.assertLive();
    const original = toText(src);
    const prepared = this.canvasId ? prepareEmbeddedImages(original) : { text: original, paints: new Map() };
    this.inner.load_str(prepared.text);
    this.embeddedImages.paints = prepared.paints;
    this.originalWithImages = prepared.paints.size ? original : undefined;
    this.inner.push_scene();
    this.emitter.emit("load");
  }
  /** Parsed document object. Returns a typed PenDocument snapshot. */
  get document() {
    this.assertLive();
    return JSON.parse(this.originalWithImages ?? this.inner.document_json());
  }
  /** Parsed pages array. Returns a typed PenPage[] snapshot. */
  get pages() {
    this.assertLive();
    if (this.originalWithImages) {
      const document = this.document;
      return document.pages ?? (document.children?.length ? [{ id: "default", name: "Page 1", children: document.children }] : []);
    }
    return JSON.parse(this.inner.pages_json());
  }
  /** Total number of pages in the loaded document. */
  get pageCount() {
    this.assertLive();
    return this.inner.page_count();
  }
  /** Zero-based index of the currently active page. */
  get activePage() {
    this.assertLive();
    return this.inner.active_page_index();
  }
  /** Current viewport state parsed from wasm (snake_case → camelCase). */
  get viewport() {
    this.assertLive();
    const v = JSON.parse(this.inner.viewport_json());
    return { panX: v.pan_x, panY: v.pan_y, zoom: v.zoom };
  }
  /** Set viewport pan and zoom simultaneously. */
  setViewport(v) {
    this.assertLive();
    this.inner.set_viewport(v.panX, v.panY, v.zoom);
    this.emitter.emit("viewportchange");
  }
  /** Change zoom level while keeping current pan position. */
  setZoom(z) {
    this.assertLive();
    const c = this.viewport;
    this.inner.set_viewport(c.panX, c.panY, z);
    this.emitter.emit("viewportchange");
  }
  /** Pan to a new position while keeping current zoom level. */
  panTo(panX, panY) {
    this.assertLive();
    const c = this.viewport;
    this.inner.set_viewport(panX, panY, c.zoom);
    this.emitter.emit("viewportchange");
  }
  panBy(dx, dy) {
    const { panX, panY } = this.viewport;
    this.panTo(panX + dx, panY + dy);
  }
  zoomBy(factor) {
    this.setZoom(Math.min(16, Math.max(0.01, this.viewport.zoom * factor)));
  }
  forwardWheel(dx, dy, zoom, x, y) {
    this.assertLive();
    this.inner.forward_wheel(dx, dy, zoom, x, y);
    this.emitter.emit("viewportchange");
  }
  /** Zoom to fit the given width/height into the canvas viewport. */
  zoomToFit(w, h) {
    this.assertLive();
    this.inner.zoom_to_fit(w, h);
    this.emitter.emit("viewportchange");
  }
  /** Export the current document to SVG bytes.
   *  Only 'svg' is supported in v1; any other format throws immediately. */
  export(opts) {
    this.assertLive();
    if (opts.format !== "svg") throw new Error(`op-web-sdk: format "${opts.format}" not supported in v1 (use 'svg')`);
    if (this.originalWithImages) {
      const original = new Viewer();
      try {
        original.load_str(this.originalWithImages);
        return _export(original, "svg");
      } finally {
        original.free();
      }
    }
    return _export(this.inner, "svg");
  }
  /** Tear down the viewer: detach from the canvas, free the wasm instance,
   *  and clear all event subscriptions.
   *  Idempotent — safe to call more than once. */
  destroy() {
    if (this.destroyed) return;
    this.destroyed = true;
    this.inner.detach();
    this.embeddedImages.dispose?.();
    if (this.canvasId) embeddedImagesByCanvas.delete(this.canvasId);
    this.inner.free();
    this.emitter.clear();
  }
  /** @internal Expose the underlying wasm instance for sub-class access. */
  get _inner() {
    return this.inner;
  }
};
async function createViewer(opts) {
  await ensureWasm(opts.wasmUrl);
  const inner = new Viewer();
  const id = ensureCanvasId(opts.canvas);
  const viewer = new OpViewer(inner, id);
  embeddedImagesByCanvas.set(id, viewer.embeddedImages);
  try {
    if (opts.doc !== void 0) viewer.load(opts.doc);
    await inner.attach_canvas(id);
    return viewer;
  } catch (error) {
    viewer.destroy();
    throw error;
  }
}

async function createOffscreenViewer(canvas, size, onFrame) {
  // The SDK's WASM bindings expect window and canvas layout APIs. Provide the
  // geometry supplied by the preview without giving the worker a DOM.
  Object.defineProperties(canvas, {
    clientWidth: { get: () => size.width },
    clientHeight: { get: () => size.height },
  });
  offscreen = {
    canvas,
    size,
    onFrame,
    window: {
      document: { getElementById: () => canvas },
      requestAnimationFrame: requestAnimationFrame.bind(globalThis),
      devicePixelRatio: 1,
    },
  };
  return createViewer({ canvas, wasmUrl: new URL("./viewer.wasm", import.meta.url) });
}

// src/index.ts
var VERSION = "0.8.0";
export {
  OpViewer,
  VERSION,
  createOffscreenViewer,
  createViewer
};
