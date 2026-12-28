import type { Metadata } from "next";
import { LoginForm } from "./form";

export const metadata: Metadata = { title: "Sign in" };

export default function LoginPage() {
  return (
    <div className="login">
      <h1>Sign in</h1>
      <p>For the owner of this recorder. Published runs are open to everyone without signing in.</p>
      <LoginForm />
    </div>
  );
}
