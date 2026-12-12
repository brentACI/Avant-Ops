"use client";

type NativeBridge = { webkit?: { messageHandlers?: { hq?: { postMessage: (m: unknown) => void } } } };

/**
 * Print / Save as PDF. In the iPhone app (which has no window.print), the app lays the page out on paper
 * itself and opens it as a PDF you can zoom, share or print (roadmap 28).
 */
export function PrintButton({ label = "Print / Save as PDF" }: { label?: string }) {
  return (
    <button
      type="button"
      onClick={() => {
        const app = (window as unknown as NativeBridge).webkit?.messageHandlers?.hq;
        if (app) app.postMessage({ type: "print", title: document.title });
        else window.print();
      }}
    >
      {label}
    </button>
  );
}
