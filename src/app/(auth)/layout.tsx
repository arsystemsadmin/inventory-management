import { redirect } from "next/navigation";
import { isPitchDemo } from "@/lib/demo/pitch-flag";
import { AuthShell } from "@/components/auth/auth-shell";

export default function AuthLayout({ children }: { children: React.ReactNode }) {
  if (isPitchDemo) redirect("/try");
  return <AuthShell>{children}</AuthShell>;
}
