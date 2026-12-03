import type { Metadata } from "next";

import { AuthShell } from "@/components/onboarding/auth-shell";

export const metadata: Metadata = {
  title: "Sign In | DZN Network",
  description: "Sign in with Discord to access DZN Network player and server-owner tools.",
  robots: { index: false, follow: false },
};

export default function LoginPage() {
  return (
    <AuthShell
      title="Login to DZN Network"
      description="Use Discord to sign in. The Player Hub is free and you do not need to own a DayZ server."
      actionLabel="Login with Discord"
      authStartHref="/api/auth/mock/start"
      hideNavActions
      resolveAuthMode
      generalSignIn
    />
  );
}
