"use client";

export default function PrintInvoiceButton() {
  return (
    <button
      type="button"
      onClick={() => window.print()}
      className="mt-6 rounded-xl bg-[var(--brand-primary)] px-8 py-3 text-white"
    >
      Print Invoice
    </button>
  );
}
