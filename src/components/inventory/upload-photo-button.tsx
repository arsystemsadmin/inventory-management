"use client";

import { ImageUp } from "lucide-react";
import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { useT } from "@/i18n/client";

/**
 * Pick an existing photo (gallery or files) instead of taking one. The
 * camera inputs use capture="environment", which on phones opens the camera
 * straight away; this one lets the phone offer the photo library.
 */
export function UploadPhotoButton({ onChange, disabled, short, size = "default", className, testId }: {
  onChange: (e: React.ChangeEvent<HTMLInputElement>) => void;
  disabled?: boolean;
  /** "Upload" instead of "Upload photo". */
  short?: boolean;
  size?: "default" | "sm" | "lg";
  className?: string;
  testId?: string;
}) {
  const t = useT();
  return (
    <label className={cn(buttonVariants({ variant: "outline", size }), "min-h-11 cursor-pointer focus-within:ring-2 focus-within:ring-ring focus-within:ring-offset-2 focus-within:ring-offset-background", disabled && "pointer-events-none opacity-50", className)}>
      <ImageUp className="size-5" strokeWidth={1.5} /> {short ? t("photo.uploadShort") : t("photo.upload")}
      <input type="file" accept="image/*" className="sr-only" onChange={onChange} disabled={disabled} data-testid={testId} />
    </label>
  );
}
