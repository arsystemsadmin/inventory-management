import * as React from "react";
import { Card as AstryxCard } from "@astryxdesign/core/Card";
import { cn } from "@/lib/utils";

/**
 * Card primitive, backed by Astryx Card (flat: elevation none).
 * Subcomponents keep the existing API; padding lives on header/content
 * so the Astryx card itself stays padding-free.
 */
function Card({ className, children, ...props }: React.ComponentProps<"div">) {
  return (
    <div data-slot="card" className={cn("min-w-0", className)} {...props}>
      <AstryxCard elevation="none" padding={0}>
        <div className="flex flex-col gap-4 py-4">{children}</div>
      </AstryxCard>
    </div>
  );
}
function CardHeader({ className, ...props }: React.ComponentProps<"div">) {
  return <div data-slot="card-header" className={cn("flex flex-col gap-1 px-4", className)} {...props} />;
}
function CardTitle({ className, ...props }: React.ComponentProps<"div">) {
  return <div data-slot="card-title" className={cn("text-base leading-tight font-semibold", className)} {...props} />;
}
function CardDescription({ className, ...props }: React.ComponentProps<"div">) {
  return <div data-slot="card-description" className={cn("text-sm text-muted-foreground", className)} {...props} />;
}
function CardContent({ className, ...props }: React.ComponentProps<"div">) {
  return <div data-slot="card-content" className={cn("px-4", className)} {...props} />;
}
function CardFooter({ className, ...props }: React.ComponentProps<"div">) {
  return <div data-slot="card-footer" className={cn("flex items-center px-4", className)} {...props} />;
}

export { Card, CardHeader, CardTitle, CardDescription, CardContent, CardFooter };
