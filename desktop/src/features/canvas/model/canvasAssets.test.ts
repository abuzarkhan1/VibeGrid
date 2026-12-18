import { describe, expect, it } from "vitest";
import {
  DEFAULT_FONT_CATALOG,
  base64ToBytes,
  buildImageLayerTree,
  bytesToBase64,
  canAddAssets,
  fontAssets,
  fontFaceCss,
  fontStackFor,
  guessFontMetaFromFileName,
  imageAssets,
  importedFontFamilies,
  isFontFamilyAvailable,
  isFontAsset,
  isImageAsset,
  isWoff2Bytes,
  mergeFontCatalog,
  mimeFromFileName,
  normalizeImageMime,
  primaryFontFamily,
  validateFontFile,
  validateImageFile,
  workFontFaceCss,
} from "./canvasAssets";
import type { CanvasWork } from "./types";
import { CANVAS_LIMITS } from "./types";

function workWithAssets(assets: CanvasWork["assets"]): CanvasWork {
  return {
    version: 1,
    kind: "work",
    id: "work-1",
    title: "Work",
    createdAt: 1,
    updatedAt: 1,
    pages: [],
    assets,
  };
}

describe("image validation", () => {
  it("normalizes MIME types and file extensions", () => {
    expect(normalizeImageMime("image/jpg")).toBe("image/jpeg");
    expect(normalizeImageMime("IMAGE/PNG")).toBe("image/png");
    expect(normalizeImageMime("image/svg+xml")).toBeNull();
    expect(mimeFromFileName("photo.JPEG")).toBe("image/jpeg");
    expect(mimeFromFileName("shot.webp")).toBe("image/webp");
    expect(mimeFromFileName("anim.gif")).toBe("image/gif");
    expect(mimeFromFileName("notes.txt")).toBeNull();
  });

  it("validates files by type and size", () => {
    expect(validateImageFile({ name: "a.png", type: "image/png", size: 1024 })).toEqual({
      ok: true,
      mimeType: "image/png",
    });
    expect(validateImageFile({ name: "a.png", type: "", size: 1024 }).mimeType).toBe("image/png");
    expect(validateImageFile({ name: "a.svg", type: "image/svg+xml", size: 10 }).ok).toBe(false);
    expect(validateImageFile({ name: "a.png", type: "image/png", size: 0 }).ok).toBe(false);
    expect(
      validateImageFile({ name: "a.png", type: "image/png", size: CANVAS_LIMITS.assetBytes + 1 })
        .ok,
    ).toBe(false);
  });

  it("checks the per-work asset limit", () => {
    expect(canAddAssets({ assets: [] })).toBe(true);
    expect(
      canAddAssets({
        assets: new Array(CANVAS_LIMITS.assets).fill({ id: "a" }) as CanvasWork["assets"],
      }),
    ).toBe(false);
  });
});

describe("base64 helpers", () => {
  it("round-trips bytes", () => {
    const bytes = new Uint8Array([0, 1, 2, 250, 255, 119, 79, 70, 50]);
    const base64 = bytesToBase64(bytes);
    expect(base64ToBytes(base64)).toEqual(bytes);
    expect(isWoff2Bytes(bytes.subarray(5))).toBe(true);
    expect(isWoff2Bytes(bytes)).toBe(false);
  });
});

describe("buildImageLayerTree", () => {
  it("creates a positioned img layer referencing the asset", () => {
    const built = buildImageLayerTree({
      assetId: "asset-1",
      name: "Hero image",
      x: 12.4,
      y: 20.6,
      width: 160.2,
      height: 90.7,
      createId: () => "img-layer",
    });
    expect(built.rootIds).toEqual(["img-layer"]);
    expect(built.tree.roots).toEqual(["img-layer"]);
    expect(built.tree.nodes).toHaveLength(1);
    expect(built.tree.nodes[0]).toMatchObject({
      type: "element",
      id: "img-layer",
      tag: "img",
      attributes: {
        src: "vg-asset:asset-1",
        alt: "Hero image",
      },
    });
    const style = built.tree.nodes[0].type === "element" ? built.tree.nodes[0].attributes?.style : "";
    expect(style).toContain("position: absolute");
    expect(style).toContain("left: 12px");
    expect(style).toContain("top: 21px");
    expect(style).toContain("width: 160px");
    expect(style).toContain("height: 91px");
    expect(style).toContain("object-fit: contain");
  });
});

describe("fonts", () => {
  it("guesses font metadata from file names", () => {
    expect(guessFontMetaFromFileName("Inter-Bold.woff2")).toEqual({
      family: "Inter",
      weight: 700,
      style: "normal",
    });
    expect(guessFontMetaFromFileName("Brand Sans Italic.woff2")).toEqual({
      family: "Brand Sans",
      weight: 400,
      style: "italic",
    });
    expect(guessFontMetaFromFileName("AcmeDisplay-SemiBold.woff2")).toEqual({
      family: "Acme Display",
      weight: 600,
      style: "normal",
    });
    expect(guessFontMetaFromFileName("Mystery.woff2").family).toBe("Mystery");
  });

  it("validates WOFF2 files", () => {
    expect(validateFontFile({ name: "Font.woff2", size: 2048 }).ok).toBe(true);
    expect(validateFontFile({ name: "Font.ttf", size: 2048 }).ok).toBe(false);
    expect(validateFontFile({ name: "Font.woff2", size: 0 }).ok).toBe(false);
    expect(
      validateFontFile({ name: "Font.woff2", size: CANVAS_LIMITS.assetBytes + 1 }).ok,
    ).toBe(false);
  });

  it("maps families to CSS stacks", () => {
    expect(fontStackFor("System UI")).toContain("system-ui");
    expect(fontStackFor("Georgia")).toContain("Georgia");
    expect(fontStackFor("Geist")).toContain("Geist");
    expect(fontStackFor("Brand Sans")).toBe('"Brand Sans", sans-serif');
    expect(primaryFontFamily('"Playfair Display", Georgia, serif')).toBe("Playfair Display");
    expect(primaryFontFamily(null)).toBe("");
  });

  it("marks only offline-available families as bundled", () => {
    const families = DEFAULT_FONT_CATALOG.map((entry) => entry.family);
    expect(new Set(families).size).toBe(families.length);
    const geist = DEFAULT_FONT_CATALOG.find((entry) => entry.family === "Geist");
    expect(geist).toMatchObject({ category: "sans-serif", bundled: true });
    const bundled = DEFAULT_FONT_CATALOG.filter((entry) => entry.bundled).map(
      (entry) => entry.family,
    );
    expect(bundled).toEqual(
      expect.arrayContaining([
        "Geist",
        "System UI",
        "Georgia",
        "Times New Roman",
        "Courier New",
      ]),
    );
    // Catalog families that are not shipped or guaranteed by the OS need a
    // local WOFF2 import to render offline.
    for (const family of ["Inter", "JetBrains Mono", "Playfair Display", "DM Sans"]) {
      expect(
        DEFAULT_FONT_CATALOG.find((entry) => entry.family === family)?.bundled,
      ).toBe(false);
    }
  });

  it("requires a local WOFF2 import before non-bundled families are available", () => {
    const inter = DEFAULT_FONT_CATALOG.find((entry) => entry.family === "Inter")!;
    const geist = DEFAULT_FONT_CATALOG.find((entry) => entry.family === "Geist")!;
    const empty = workWithAssets([]);
    const noImports = importedFontFamilies(empty);
    expect([...noImports]).toEqual([]);
    expect(isFontFamilyAvailable(geist, noImports)).toBe(true);
    expect(isFontFamilyAvailable(inter, noImports)).toBe(false);

    const imported = workWithAssets([
      {
        id: "font-1",
        sha256: "abc",
        mimeType: "font/woff2",
        font: { family: "Inter", weight: 400, style: "normal" },
        sizeBytes: 1000,
      },
    ]);
    const families = importedFontFamilies(imported);
    expect(families.has("inter")).toBe(true);
    expect(isFontFamilyAvailable(inter, families)).toBe(true);
    expect(
      isFontFamilyAvailable(
        { family: "Brand Sans", bundled: false, category: "custom" },
        noImports,
      ),
    ).toBe(true);
  });

  it("merges uploaded fonts into the catalog and builds @font-face rules", () => {
    const work = workWithAssets([
      {
        id: "font-1",
        sha256: "abc",
        mimeType: "font/woff2",
        name: "Brand Bold",
        font: { family: "Brand Sans", weight: 700, style: "normal" },
        sizeBytes: 1000,
      },
      {
        id: "img-1",
        sha256: "def",
        mimeType: "image/png",
        name: "shot",
        sizeBytes: 1000,
      },
    ]);
    expect(isFontAsset(work.assets![0])).toBe(true);
    expect(isImageAsset(work.assets![1])).toBe(true);
    expect(fontAssets(work)).toHaveLength(1);
    expect(imageAssets(work)).toHaveLength(1);

    const catalog = mergeFontCatalog(DEFAULT_FONT_CATALOG, work);
    expect(catalog.some((entry) => entry.family === "Brand Sans")).toBe(true);
    expect(catalog.find((entry) => entry.family === "Brand Sans")).toMatchObject({
      category: "custom",
      weights: [700],
    });
    // Existing catalog families are not duplicated.
    expect(
      mergeFontCatalog(DEFAULT_FONT_CATALOG, work).filter((entry) => entry.family === "Inter"),
    ).toHaveLength(1);
    expect(mergeFontCatalog([], work).length).toBe(DEFAULT_FONT_CATALOG.length + 1);

    const css = workFontFaceCss(work, (id) => `vibegridcanvas://${id}`);
    expect(css).toContain('font-family: "Brand Sans"');
    expect(css).toContain('src: url("vibegridcanvas://font-1") format("woff2")');
    expect(css).toContain("font-weight: 700");
    expect(css).toContain("font-display: swap");
    expect(
      fontFaceCss([
        {
          assetId: "x",
          font: { family: 'Bad "Quote"', weight: 400, style: "italic" },
          url: "url",
        },
      ]),
    ).toContain('font-family: "Bad Quote"');
  });
});
