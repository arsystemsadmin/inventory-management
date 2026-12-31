import { previewInvite } from "@/app/actions/invites";
import { isDemoMode } from "@/lib/mode";
import { JoinForm } from "./join-form";
import { JoinInvalid } from "./join-invalid";
import { DemoUnavailable } from "@/components/demo-unavailable";
import { getT } from "@/i18n/server";

export async function generateMetadata() {
  const t = await getT();
  return { title: `${t("invites.joinTitle")} · Binventory`, robots: { index: false, follow: false } };
}

/** A new employee opens the owner's invite link. */
export default async function JoinPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  if (isDemoMode) return <DemoUnavailable k="invites.notInDemo" boxed />;
  const invite = await previewInvite(token);
  if (!invite.valid) return <JoinInvalid reason={invite.reason ?? "notFound"} />;
  return <JoinForm token={token} businessName={invite.businessName} storeNames={invite.storeNames} />;
}
