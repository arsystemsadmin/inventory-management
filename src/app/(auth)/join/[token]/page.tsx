import { previewInvite } from "@/app/actions/invites";
import { isDemoMode } from "@/lib/mode";
import { JoinForm } from "./join-form";
import { getT } from "@/i18n/server";

export async function generateMetadata() {
  const t = await getT();
  return { title: `${t("invites.joinTitle")} · Binventory`, robots: { index: false, follow: false } };
}

/** A new employee opens the owner's invite link. */
export default async function JoinPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const t = await getT();
  if (isDemoMode) return <p className="text-center text-sm text-muted-foreground">{t("invites.notInDemo")}</p>;
  const invite = await previewInvite(token);
  if (!invite.valid) {
    return (
      <div className="rounded-lg border bg-background p-6 text-center">
        <h1 className="text-lg font-semibold">{t("invites.invalidTitle")}</h1>
        <p className="mt-2 text-sm text-muted-foreground">{t(`invites.reason.${invite.reason ?? "notFound"}`)}</p>
      </div>
    );
  }
  return <JoinForm token={token} businessName={invite.businessName} storeNames={invite.storeNames} />;
}
