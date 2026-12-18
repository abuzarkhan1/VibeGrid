import { expect, test } from "@playwright/test";

interface CanvasRendererHandle {
  elementForLayer(id: string): Element | null;
  render(frame: unknown): void;
  readonly shadow: ShadowRoot;
}

interface CanvasWindow {
  __canvasRenderer: {
    renderer: CanvasRendererHandle;
    frame: unknown;
    updatedFrame: unknown;
  };
  __canvasPwned?: boolean;
}

test.beforeEach(async ({ page }) => {
  await page.goto("/tests/browser/canvas-renderer.html");
  await expect
    .poll(() =>
      page.evaluate(() =>
        Boolean((window as unknown as Partial<CanvasWindow>).__canvasRenderer),
      ),
    )
    .toBe(true);
});

test("renders a layer tree inside an open shadow root without parsing HTML", async ({
  page,
}) => {
  const summary = await page.evaluate(() => {
    const host = document.getElementById("host")!;
    const shadow = host.shadowRoot!;
    const renderer = (window as unknown as CanvasWindow).__canvasRenderer
      .renderer;
    const frameEl = shadow.querySelector("[data-vc-frame]") as HTMLElement;
    const card = renderer.elementForLayer("l1")!;
    const heading = renderer.elementForLayer("l2")!;
    const img = renderer.elementForLayer("l7")!;
    const link = renderer.elementForLayer("l8")!;
    const button = renderer.elementForLayer("l10") as HTMLButtonElement;
    const input = renderer.elementForLayer("l12") as HTMLInputElement;
    const themed = renderer.elementForLayer("l27")!;
    const plain = renderer.elementForLayer("l5")!;
    const cardStyle = getComputedStyle(card);
    return {
      shadowMode: shadow.mode,
      frameSize: [frameEl.style.width, frameEl.style.height],
      frameBackground: getComputedStyle(frameEl).backgroundColor,
      frameLetterSpacing: getComputedStyle(frameEl).letterSpacing,
      framePosition: getComputedStyle(frameEl).position,
      frameStyleAttr: frameEl.getAttribute("style"),
      cardTag: card.tagName,
      cardStyleAttr: card.getAttribute("style"),
      cardBackground: cardStyle.backgroundColor,
      cardColor: cardStyle.color,
      cardPaddingTop: cardStyle.paddingTop,
      cardPosition: cardStyle.position,
      cardWidth: (card as HTMLElement).style.width,
      cardCursor: (card as HTMLElement).style.cursor,
      headingText: heading.textContent,
      headingAttributes: Array.from(heading.attributes)
        .map((attribute) => attribute.name)
        .sort(),
      imgSrc: img.getAttribute("src"),
      imgOnerror: img.hasAttribute("onerror"),
      linkHref: link.getAttribute("href"),
      buttonDisabled: button.disabled,
      buttonTabIndex: button.getAttribute("tabindex"),
      buttonInert: button.hasAttribute("inert"),
      buttonPointerEvents: getComputedStyle(button).pointerEvents,
      inputDisabled: input.disabled,
      inputTabIndex: input.getAttribute("tabindex"),
      scriptCount: shadow.querySelectorAll("script").length,
      foreignObjectCount: shadow.querySelectorAll("foreignObject").length,
      pwned: (window as unknown as CanvasWindow).__canvasPwned,
      themedLetterSpacing: getComputedStyle(themed).letterSpacing,
      plainColor: getComputedStyle(plain).color,
      plainFontSize: getComputedStyle(plain).fontSize,
      plainLineHeight: getComputedStyle(plain).lineHeight,
      plainLetterSpacing: getComputedStyle(plain).letterSpacing,
      plainFontFamily: getComputedStyle(plain).fontFamily,
      unwrappedLayerIsElement: renderer.elementForLayer("l24") !== null,
      unwrappedTextRendered: shadow.textContent?.includes("Unwrapped") ?? false,
    };
  });

  expect(summary.shadowMode).toBe("open");
  expect(summary.frameSize).toEqual(["320px", "240px"]);
  expect(summary.frameBackground).toBe("rgb(17, 34, 51)");
  expect(summary.frameLetterSpacing).toBe("3px");
  expect(summary.framePosition).toBe("relative");
  expect(summary.frameStyleAttr).not.toContain("cursor");
  expect(summary.frameStyleAttr).not.toContain("fixed");
  expect(summary.frameStyleAttr).not.toContain("100vw");
  expect(summary.frameStyleAttr).not.toContain("<script>");
  expect(summary.cardTag).toBe("DIV");
  // The renderer re-checks styles: cursor, viewport units and fixed position never land.
  expect(summary.cardStyleAttr).toBe(
    "padding: 16px; background-color: #102030; color: #f0f0f0",
  );
  expect(summary.cardBackground).toBe("rgb(16, 32, 48)");
  expect(summary.cardColor).toBe("rgb(240, 240, 240)");
  expect(summary.cardPaddingTop).toBe("16px");
  expect(summary.cardPosition).toBe("static");
  expect(summary.cardWidth).toBe("");
  expect(summary.cardCursor).toBe("");

  // Text stays literal: angle brackets and ampersands are never parsed as markup.
  expect(summary.headingText).toBe("Hello <world> & friends");
  expect(summary.headingAttributes).toEqual(["data-name", "data-vc-layer"]);
  expect(summary.imgSrc).toMatch(/^data:image\/png;base64,/);
  expect(summary.imgOnerror).toBe(false);
  expect(summary.linkHref).toBeNull();
  expect(summary.scriptCount).toBe(0);
  expect(summary.foreignObjectCount).toBe(0);
  expect(summary.pwned).toBeUndefined();
  expect(summary.unwrappedLayerIsElement).toBe(false);
  expect(summary.unwrappedTextRendered).toBe(true);

  // Form controls are drawn but inert.
  expect(summary.buttonDisabled).toBe(true);
  expect(summary.buttonTabIndex).toBe("-1");
  expect(summary.buttonInert).toBe(true);
  expect(summary.buttonPointerEvents).toBe("none");
  expect(summary.inputDisabled).toBe(true);
  expect(summary.inputTabIndex).toBe("-1");

  // Frame-root declarations apply and inherit; app styles do not leak through the shadow boundary.
  expect(summary.themedLetterSpacing).toBe("3px");
  // The span inherits the card's inline color instead of the page's red `.plain` rule.
  expect(summary.plainColor).toBe("rgb(240, 240, 240)");
  // Engine initial font size (16px Chromium, 13px WebKit), never the host's 44px.
  expect(Number.parseFloat(summary.plainFontSize)).toBeLessThanOrEqual(16);
  expect(summary.plainLineHeight).toBe("normal");
  // Inherits the frame's 3px, not the page's `.plain { letter-spacing: 9px }`.
  expect(summary.plainLetterSpacing).toBe("3px");
});

test("renders inline SVG in the SVG namespace with scoped IDs", async ({
  page,
}) => {
  const svg = await page.evaluate(() => {
    const shadow = document.getElementById("host")!.shadowRoot!;
    const renderer = (window as unknown as CanvasWindow).__canvasRenderer
      .renderer;
    const root = renderer.elementForLayer("l13")!;
    const gradient = renderer.elementForLayer("l15")!;
    const path = renderer.elementForLayer("l17")!;
    const use = renderer.elementForLayer("l18")!;
    const droppedPaint = renderer.elementForLayer("l21")!;
    return {
      rootNamespace: root.namespaceURI,
      rootTag: root.tagName,
      rootViewBox: root.getAttribute("viewBox"),
      rootOnload: root.hasAttribute("onload"),
      gradientNamespace: gradient.namespaceURI,
      gradientTag: gradient.tagName,
      gradientId: gradient.getAttribute("id"),
      scopedLookupInShadow: shadow.getElementById("vc.l15.grad")?.tagName ?? null,
      scopedLookupInDocument: document.getElementById("vc.l15.grad"),
      pathFill: path.getAttribute("fill"),
      pathStroke: path.getAttribute("stroke"),
      useHref: use.getAttribute("href"),
      droppedPaintFill: droppedPaint.getAttribute("fill"),
      foreignObjectDropped: renderer.elementForLayer("l19") === null,
      svgCount: shadow.querySelectorAll("svg").length,
    };
  });

  expect(svg.rootNamespace).toBe("http://www.w3.org/2000/svg");
  expect(svg.rootTag.toLowerCase()).toBe("svg");
  expect(svg.rootViewBox).toBe("0 0 24 24");
  expect(svg.rootOnload).toBe(false);
  expect(svg.gradientNamespace).toBe("http://www.w3.org/2000/svg");
  expect(svg.gradientTag).toBe("linearGradient");
  expect(svg.gradientId).toBe("vc.l15.grad");
  expect(svg.scopedLookupInShadow).toBe("linearGradient");
  expect(svg.scopedLookupInDocument).toBeNull();
  expect(svg.pathFill).toBe("url(#vc.l15.grad)");
  expect(svg.pathStroke).toBe("#111111");
  expect(svg.useHref).toBe("#vc.l15.grad");
  expect(svg.droppedPaintFill).toBeNull();
  expect(svg.foreignObjectDropped).toBe(true);
  expect(svg.svgCount).toBe(1);
});

test("patches layers in place and keeps node identity across edits", async ({
  page,
}) => {
  const patch = await page.evaluate(() => {
    const host = document.getElementById("host")!;
    const shadow = host.shadowRoot!;
    const fixture = (window as unknown as CanvasWindow).__canvasRenderer;
    const renderer = fixture.renderer;
    const before = {
      card: renderer.elementForLayer("l1"),
      heading: renderer.elementForLayer("l2"),
      plain: renderer.elementForLayer("l5"),
      svg: renderer.elementForLayer("l13"),
      button: renderer.elementForLayer("l10"),
    };
    renderer.render(fixture.updatedFrame);
    const after = {
      card: renderer.elementForLayer("l1"),
      heading: renderer.elementForLayer("l2"),
      plain: renderer.elementForLayer("l5"),
      svg: renderer.elementForLayer("l13"),
      button: renderer.elementForLayer("l10"),
    };
    const card = after.card!;
    const heading = after.heading!;
    const img = renderer.elementForLayer("l7")!;
    const added = renderer.elementForLayer("l30")!;
    const themed = renderer.elementForLayer("l27")!;
    return {
      sameCard: before.card === after.card,
      sameHeading: before.heading === after.heading,
      samePlain: before.plain === after.plain,
      sameSvg: before.svg === after.svg,
      buttonRemoved: after.button === null && before.button !== null,
      buttonStillConnected: before.button?.isConnected ?? false,
      headingText: heading.textContent,
      headingColor: getComputedStyle(heading).color,
      headingStyleAttr: heading.getAttribute("style"),
      cardBackground: getComputedStyle(card).backgroundColor,
      cardPaddingTop: getComputedStyle(card).paddingTop,
      addedText: added.textContent,
      addedMarginTop: getComputedStyle(added).marginTop,
      addedParentTag: added.parentElement?.tagName,
      imgSrc: img.getAttribute("src"),
      imgAlt: img.getAttribute("alt"),
      themedLetterSpacing: getComputedStyle(themed).letterSpacing,
      oldHeadingStillRendered:
        shadow.textContent?.includes("Hello <world>") ?? false,
      buttonStillRendered: shadow.textContent?.includes("Click me") ?? false,
      frameElHeight: (shadow.querySelector("[data-vc-frame]") as HTMLElement)
        .style.height,
    };
  });

  expect(patch.sameCard).toBe(true);
  expect(patch.sameHeading).toBe(true);
  expect(patch.samePlain).toBe(true);
  expect(patch.sameSvg).toBe(true);
  expect(patch.buttonRemoved).toBe(true);
  expect(patch.buttonStillConnected).toBe(false);
  expect(patch.headingText).toBe("Updated heading");
  expect(patch.headingColor).toBe("rgb(171, 205, 239)");
  expect(patch.headingStyleAttr).toBe("color: #abcdef");
  expect(patch.cardBackground).toBe("rgb(34, 51, 68)");
  expect(patch.cardPaddingTop).toBe("8px");
  expect(patch.addedText).toBe("Added");
  expect(patch.addedMarginTop).toBe("4px");
  expect(patch.addedParentTag).toBe("P");
  expect(patch.imgSrc).toBeNull();
  expect(patch.imgAlt).toBe("Hero updated");
  expect(patch.themedLetterSpacing).toBe("3px");
  expect(patch.oldHeadingStillRendered).toBe(false);
  expect(patch.buttonStillRendered).toBe(false);
  expect(patch.frameElHeight).toBe("240px");
});
