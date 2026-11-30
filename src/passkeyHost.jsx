// Адаптер до тостів/підтвердження/демо-режиму цього застосунку (в адмінці й клієнті різні) — решта passkey-UI спільна.
import { useToast } from "./Toast";
import { useConfirm } from "./ConfirmModal";
export { DEMO as PK_DEMO } from "./demo/demoMode.js";

// toast(текст, isErr) + node для рендера
export function useHostToast() { const [toast, node] = useToast(); return { toast, node }; }
// confirm({ title, okLabel, danger }) → Promise<boolean> + node для рендера
export function useHostConfirm() { const [confirm, node] = useConfirm(); return { confirm, node }; }
