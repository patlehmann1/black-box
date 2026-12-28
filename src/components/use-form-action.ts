"use client";

import { startTransition, useActionState, type FormEvent } from "react";

type FormAction = (previous: string | null, form: FormData) => Promise<string | null>;

/** Submits without React's automatic form reset, which would clear the person's choices when the server rejects them. */
export function useFormAction(action: FormAction) {
  const [error, submit, pending] = useActionState(action, null);
  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    startTransition(() => submit(form));
  };
  return { error, pending, onSubmit };
}
