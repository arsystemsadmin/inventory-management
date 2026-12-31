"use client";

import { LogOut } from "lucide-react";
import { logout } from "@/app/actions/auth";
import { Button } from "@/components/ui/button";
import { useT } from "@/i18n/client";

/** Sign-out form, client-rendered so its label flips with EN/HE in place. */
export function SignOutButton() {
  const t = useT();
  return (
    <form action={logout}>
      <Button type="submit" variant="outline" size="lg"><LogOut /> {t("common.signOut")}</Button>
    </form>
  );
}
