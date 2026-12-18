"use client";
import * as React from "react";
import { Slot } from "@radix-ui/react-slot";
import { cva, type VariantProps } from "class-variance-authority";
import { Button as AstryxButton } from "@astryxdesign/core/Button";
import { IconButton as AstryxIconButton } from "@astryxdesign/core/IconButton";
import { cn } from "@/lib/utils";

/**
 * Button primitive, backed by Astryx (Kitchen table theme).
 * Keeps the app's existing variant/size API so call sites don't change:
 * default/success -> primary, outline -> secondary, ghost/link -> ghost.
 * Sizes map to Astryx element heights (md 44px, lg 48px) so every button
 * meets the 44px touch target. Call sites that pass custom color classes
 * (e.g. WhatsApp green) keep a flat native button with the same geometry.
 */
const buttonVariants = cva(
  "inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-md text-sm font-medium transition-colors disabled:pointer-events-none disabled:opacity-50 [&_svg]:pointer-events-none [&_svg:not([class*='size-'])]:size-5 shrink-0 [&_svg]:shrink-0 outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background",
  {
    variants: {
      variant: {
        default: "bg-primary text-primary-foreground hover:bg-brand-green-deep",
        destructive: "bg-destructive text-white hover:bg-destructive/90",
        outline: "border border-input bg-card hover:bg-muted",
        secondary: "bg-secondary text-secondary-foreground hover:bg-brand-pale",
        ghost: "hover:bg-muted",
        link: "text-primary underline-offset-4 hover:underline",
        success: "bg-primary text-white hover:bg-brand-green-deep",
      },
      size: {
        default: "h-11 px-4 has-[>svg]:px-3",
        sm: "h-11 rounded-md gap-1.5 px-3 has-[>svg]:px-2.5",
        lg: "h-12 rounded-md px-5 has-[>svg]:px-4 text-base",
        xl: "h-14 rounded-md px-6 text-lg",
        icon: "size-11",
        "icon-lg": "size-12",
      },
    },
    defaultVariants: { variant: "default", size: "default" },
  },
);

type ButtonProps = React.ComponentProps<"button"> &
  VariantProps<typeof buttonVariants> & { asChild?: boolean };

const ASTRYX_VARIANT = {
  default: "primary",
  success: "primary",
  destructive: "destructive",
  outline: "secondary",
  secondary: "secondary",
  ghost: "ghost",
  link: "ghost",
} as const;

function textOf(node: React.ReactNode): string {
  if (node == null || typeof node === "boolean") return "";
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(textOf).join(" ");
  if (React.isValidElement(node)) {
    return textOf((node.props as { children?: React.ReactNode }).children);
  }
  return "";
}

/** Split children into leading icon element(s) and the rest. */
function splitIcon(children: React.ReactNode): { icon?: React.ReactNode; rest: React.ReactNode } {
  const parts = React.Children.toArray(children);
  const iconIdx = parts.findIndex(
    (p) => React.isValidElement(p) && typeof p.type !== "string",
  );
  if (iconIdx === -1) return { rest: children };
  const icon = parts[iconIdx];
  const rest = parts.filter((_, i) => i !== iconIdx);
  return { icon, rest: rest.length ? rest : undefined };
}

const CUSTOM_COLOR = /bg-\[|bg-violet|text-destructive|bg-brand|hover:bg-/;

function Button({ className, variant, size, asChild = false, children, ...props }: ButtonProps) {
  const v = variant ?? "default";
  const s = size ?? "default";
  const customColor = className != null && CUSTOM_COLOR.test(className);

  // Custom-colored buttons (WhatsApp green, violet plan CTA) keep a flat
  // native button: Astryx variants can't carry third-party brand colors.
  if (customColor) {
    const Comp = asChild ? Slot : "button";
    return (
      <Comp data-slot="button" className={cn(buttonVariants({ variant: v, size: s, className }))} {...props}>
        {children}
      </Comp>
    );
  }

  const astryxVariant = ASTRYX_VARIANT[v];
  const astryxSize = s === "sm" ? "md" : s === "lg" || s === "xl" ? "lg" : "md";
  const { disabled, type, onClick, title } = props;
  const ariaLabel = (props as Record<string, unknown>)["aria-label"] as string | undefined;
  const ariaBusy = (props as Record<string, unknown>)["aria-busy"];
  const isLoading = ariaBusy === true || ariaBusy === "true";
  const testId = (props as Record<string, unknown>)["data-testid"] as string | undefined;

  // asChild: render as a link through Astryx's href support.
  if (asChild && React.isValidElement(children)) {
    const childProps = children.props as {
      href?: string;
      target?: string;
      rel?: string;
      children?: React.ReactNode;
    };
    const { icon, rest } = splitIcon(childProps.children);
    const label = textOf(rest).trim() || ariaLabel || "Button";
    if (disabled || !childProps.href) {
      return (
        <span className={cn("inline-flex", className)}>
          <AstryxButton label={label} icon={icon} variant={astryxVariant} size={astryxSize} isDisabled width="100%">
            {rest}
          </AstryxButton>
        </span>
      );
    }
    return (
      <span className={cn("inline-flex", className)}>
        <AstryxButton
          label={label}
          icon={icon}
          variant={astryxVariant}
          size={astryxSize}
          href={childProps.href}
          target={childProps.target}
          rel={childProps.rel}
          width="100%"
        >
          {rest}
        </AstryxButton>
      </span>
    );
  }

  const isIconOnly = s === "icon" || s === "icon-lg";
  if (isIconOnly) {
    const { icon } = splitIcon(children);
    const label = ariaLabel || title || textOf(children).trim() || "Button";
    return (
      <span className={cn("inline-flex", className)} data-testid={testId}>
        <AstryxIconButton
          label={label}
          icon={icon ?? children}
          variant={astryxVariant}
          size={s === "icon-lg" ? "lg" : "md"}
          isDisabled={disabled}
          isLoading={isLoading}
          type={type ?? "button"}
          onClick={onClick as React.MouseEventHandler}
          tooltip={title}
        />
      </span>
    );
  }

  const { icon, rest } = splitIcon(children);
  const label = textOf(rest).trim() || ariaLabel || "Button";
  return (
    <span className={cn("inline-flex", className)} data-testid={testId}>
      <AstryxButton
        label={label}
        icon={icon}
        variant={astryxVariant}
        size={astryxSize}
        isDisabled={disabled}
        isLoading={isLoading}
        type={type ?? "button"}
        name={props.name}
        value={props.value}
        form={props.form}
        onClick={onClick as React.MouseEventHandler}
        tooltip={title}
        width="100%"
      >
        {rest}
      </AstryxButton>
    </span>
  );
}

export { Button, buttonVariants };
