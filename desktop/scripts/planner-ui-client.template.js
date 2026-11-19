// Template for desktop/resources/dsh/plugins/planner-ui/client.js: dsh's browser-side module
// format, hand-written (no build step). `node desktop/scripts/gen-zh-tw.mjs` embeds the
// generated zh-TW pack at the PACK marker below and writes client.js. Do not edit client.js.
//
// Three jobs (plan Task 8):
//   1. register the zh-TW language (fallback zh) and its dictionaries;
//   2. start a draft session when the host posts { type: "planner:prefill", prompt };
//   3. replace dsh's build label, hero mark and "preview" badge with planner branding.
window.__ModuleLoader__.load({
  id: "planner-ui",
  factory: (require) => {
    const api = { exports: {} };
    const React = require("react");
    const h = React.createElement;
    const PACK = /*PACK*/ {};
    const MAX_PROMPT_LENGTH = 8000;
    const BRAND_NAME = "AI 代理";

    // Sidebar mark (also the collapsed-rail button face): a plain glyph, not the whale.
    function BrandMark(props) {
      const size = (props && props.size) || 24;
      return h(
        "span",
        {
          "data-planner": "brand-mark",
          style: {
            display: "inline-flex",
            alignItems: "center",
            justifyContent: "center",
            width: size,
            height: size,
            fontSize: Math.round(size * 0.7),
            fontWeight: 600,
          },
        },
        "AI",
      );
    }
    function BrandName() {
      return h("span", { "data-planner": "brand-name" }, BRAND_NAME);
    }
    // Hero: no mascot. The headline text comes from the pack (conversation hero.headline).
    function HeroMark() {
      return null;
    }

    function apply(ctx) {
      ctx.effect(
        () =>
          ctx.locale.addLanguage({
            id: "zh-TW",
            label: "繁體中文（台灣）",
            fallback: "zh",
          }),
        "planner-ui: zh-TW language",
      );
      for (const ns of Object.keys(PACK))
        ctx.effect(
          () => ctx.locale.register(ns, "zh-TW", PACK[ns]),
          "planner-ui: zh-TW " + ns,
        );

      ctx.slots.inject("sidebar.brand.mark", () =>
        ctx.slots.inject("sidebar.brand.name", function* () {
          yield ctx.slots.register({ name: "sidebar.brand.mark" }, BrandMark);
          yield ctx.slots.register({ name: "sidebar.brand.name" }, BrandName);
        }),
      );
      ctx.slots.inject("conversation.hero.brand.mark", () =>
        ctx.slots.register({ name: "conversation.hero.brand.mark" }, HeroMark),
      );
      // The "preview" badge beside the hero headline is locale text with no slot of its own.
      ctx.effect(() => {
        const style = window.document.createElement("style");
        style.textContent = '[class*="_previewBadge"]{display:none !important}';
        window.document.head.appendChild(style);
        return () => style.remove();
      }, "planner-ui: hide preview badge");

      // Prefill: Electron main posts { type: "planner:prefill", prompt } into this window with
      // executeJavaScript (the view has no preload). Only our own window may post it; the
      // prompt is plain text, never evaluated or injected as HTML.
      ctx.inject(["uiWorkspace"], (ctx2) => {
        const onMessage = (event) => {
          const data = event.source === window ? event.data : null;
          if (
            !data ||
            data.type !== "planner:prefill" ||
            typeof data.prompt !== "string" ||
            data.prompt.trim() === "" ||
            data.prompt.length > MAX_PROMPT_LENGTH
          )
            return;
          ctx2.uiWorkspace.startSession(undefined, {
            prompt: data.prompt,
            whenDraftExists: "replace",
          });
        };
        window.addEventListener("message", onMessage);
        ctx2.effect(
          () => () => window.removeEventListener("message", onMessage),
          "planner-ui: prefill listener",
        );
      });
    }
    api.exports.apply = apply;
    api.exports.inject = ["locale", "slots"];
    return api.exports;
  },
});
