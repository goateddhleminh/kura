import * as TabsPrimitive from "@radix-ui/react-tabs";
import React from "react";
import { cn } from "./cn.js";

export const Tabs = TabsPrimitive.Root;

export const TabsList = React.forwardRef<
  React.ElementRef<typeof TabsPrimitive.List>,
  React.ComponentPropsWithoutRef<typeof TabsPrimitive.List>
>(({ className, ...props }, ref) => (
  <TabsPrimitive.List
    ref={ref}
    className={cn(
      "inline-flex items-center gap-0.5 rounded-lg border border-[var(--vk-border)] bg-[var(--vk-bg-subtle)] p-0.5",
      className,
    )}
    {...props}
  />
));
TabsList.displayName = "TabsList";

export const TabsTrigger = React.forwardRef<
  React.ElementRef<typeof TabsPrimitive.Trigger>,
  React.ComponentPropsWithoutRef<typeof TabsPrimitive.Trigger>
>(({ className, ...props }, ref) => (
  <TabsPrimitive.Trigger
    ref={ref}
    className={cn(
      "inline-flex items-center justify-center whitespace-nowrap rounded-md px-3 py-1.5 text-xs font-medium text-[var(--vk-fg-muted)] transition-colors duration-150 cursor-pointer hover:text-[var(--vk-fg)] data-[state=active]:bg-[var(--vk-bg-elevated)] data-[state=active]:text-[var(--vk-fg)] data-[state=active]:shadow-[var(--vk-shadow-sm)]",
      className,
    )}
    {...props}
  />
));
TabsTrigger.displayName = "TabsTrigger";

export const TabsContent = TabsPrimitive.Content;
