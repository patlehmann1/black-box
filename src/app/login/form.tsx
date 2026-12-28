"use client";

import { useActionState } from "react";
import { SubmitButton } from "@/components/submit-button";
import { signInAction } from "../actions";

export function LoginForm() {
  const [error, action] = useActionState(signInAction, null);
  return (
    <form action={action}>
      <label htmlFor="token">Owner token</label>
      <input id="token" name="token" type="password" autoComplete="current-password" required aria-describedby="token-error" />
      <p id="token-error" className="trouble" role="alert">{error}</p>
      <SubmitButton pending="Signing in">Sign in</SubmitButton>
    </form>
  );
}
