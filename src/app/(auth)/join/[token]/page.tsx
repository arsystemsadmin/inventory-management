import { Unlink } from "lucide-react";
import { EmptyState } from "@astryxdesign/core/EmptyState";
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
  if (isDemoMode) {
    return (
      <div className="rounded-lg border bg-card px-4 py-6">
        <p className="text-center text-sm text-muted-foreground">{t("invites.notInDemo")}</p>
      </div>
    );
  }
  const invite = await previewInvite(token);
  if (!invite.valid) {
    return (
      <div className="rounded-lg border bg-card px-4 py-2">
        <EmptyState
          title={t("invites.invalidTitle")}
          description={t(`invites.reason.${invite.reason ?? "notFound"}`)}
          icon={<Unlink className="size-5" strokeWidth={1.5} aria-hidden />}
          headingLevel={1}
        />
      </div>
    );
  }
  return <JoinForm token={token} businessName={invite.businessName} storeNames={invite.storeNames} />;
}
