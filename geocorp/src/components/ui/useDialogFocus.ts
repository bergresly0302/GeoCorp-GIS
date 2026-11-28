import { useEffect, useRef, type RefObject } from 'react'

interface DialogEntry { element: HTMLElement; previous: HTMLElement | null }
const dialogs: DialogEntry[] = []
let previousOverflow = ''

const focusable = (root: HTMLElement): HTMLElement[] => Array.from(root.querySelectorAll<HTMLElement>(
  'a[href], button:not(:disabled), input:not(:disabled):not([type="hidden"]), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])',
)).filter((element) => {
  if (element.closest('[hidden], [inert], [aria-hidden="true"]') || element.getAttribute('aria-disabled') === 'true') return false
  for (let node: HTMLElement | null = element; node; node = node.parentElement) {
    const style = window.getComputedStyle(node)
    if (style.display === 'none' || style.visibility === 'hidden') return false
    if (node === root) break
  }
  return true
})

/** Shared focus, Escape and scroll behavior for modals and the mobile drawer. */
export function useDialogFocus(ref: RefObject<HTMLElement>, open: boolean, onClose: () => void) {
  const closeRef = useRef(onClose)
  closeRef.current = onClose
  useEffect(() => {
    const element = ref.current
    if (!open || !element) return
    const entry: DialogEntry = { element, previous: document.activeElement instanceof window.HTMLElement ? document.activeElement : null }
    if (!dialogs.length) { previousOverflow = document.body.style.overflow; document.body.style.overflow = 'hidden' }
    dialogs.push(entry)
    // Start at the dialog container, not a potentially destructive action.
    element.focus()
    const onKey = (event: KeyboardEvent) => {
      if (dialogs[dialogs.length - 1] !== entry) return
      if (event.key === 'Escape') { event.preventDefault(); closeRef.current(); return }
      if (event.key !== 'Tab') return
      const items = focusable(element)
      if (!items.length) { event.preventDefault(); element.focus(); return }
      const active = document.activeElement
      const index = items.findIndex((item) => item === active)
      if (event.shiftKey && index <= 0) { event.preventDefault(); items[items.length - 1].focus() }
      else if (!event.shiftKey && (index === -1 || index === items.length - 1)) { event.preventDefault(); items[0].focus() }
    }
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('keydown', onKey)
      const wasTop = dialogs[dialogs.length - 1] === entry
      const index = dialogs.indexOf(entry)
      if (index !== -1) dialogs.splice(index, 1)
      if (!dialogs.length) document.body.style.overflow = previousOverflow
      if (!wasTop) return
      // A nested dialog should return focus into its still-open parent.
      const parent = dialogs[dialogs.length - 1]?.element
      if (entry.previous?.isConnected && (!parent || parent.contains(entry.previous))) entry.previous.focus()
      else if (parent?.isConnected) parent.focus()
    }
  }, [open, ref])
}
