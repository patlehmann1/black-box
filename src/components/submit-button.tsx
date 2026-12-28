"use client";

import type { ReactNode } from "react";
import { useFormStatus } from "react-dom";

export function SubmitButton({ children, pending, confirm, className }: { children: ReactNode; pending: string; confirm?: string; className?: string }) {
  const status = useFormStatus();
  return (
    <button
      className={className}
      disabled={status.pending}
      onClick={(event) => {
        if (confirm && !window.confirm(confirm)) event.preventDefault();
      }}
    >
      {status.pending ? pending : children}
    </button>
  );
}
