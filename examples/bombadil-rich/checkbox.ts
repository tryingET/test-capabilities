import { always } from "@antithesishq/bombadil";
import { actions, extract, registerCustomAction } from "@antithesishq/bombadil/browser";

const ready = extract((s) => {
  const box = s.document.querySelector<HTMLInputElement>("#confirm-box");
  const out = s.document.querySelector("#confirm-output");
  return box?.type === "checkbox" && out ? [box.checked, out.textContent] : null;
});

export const checkboxMatchesReady = always(() => {
  const pair = ready.current;
  return pair !== null && pair[1] === `Ready: ${pair[0]}`;
});

const toggle = registerCustomAction("toggleReady", async (document) => {
  const box = document.querySelector<HTMLInputElement>("#confirm-box");
  if (!box || box.type !== "checkbox") throw new Error("Missing checkbox");
  box.click();
});
export const steps = actions(() => [toggle()]);
