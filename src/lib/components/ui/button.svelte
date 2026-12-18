<script lang="ts">
  import type {
    HTMLAnchorAttributes,
    HTMLButtonAttributes,
  } from "svelte/elements";
  import type { Snippet } from "svelte";
  import { twMerge } from "tailwind-merge";
  import { tv } from "tailwind-variants";

  const buttonVariants = tv({
    base: "inline-flex min-h-11 shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-md px-4 text-sm font-semibold outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background disabled:pointer-events-none disabled:opacity-50",
    variants: {
      variant: {
        default: "bg-primary text-primary-foreground hover:bg-primary/85",
        outline: "border border-border bg-background hover:bg-muted",
        ghost: "hover:bg-muted",
        destructive:
          "bg-destructive text-destructive-foreground hover:bg-destructive/85",
      },
    },
    defaultVariants: { variant: "default" },
  });

  let {
    variant,
    class: className,
    href,
    type = "button",
    children,
    ...rest
  }: {
    variant?: "default" | "outline" | "ghost" | "destructive";
    children?: Snippet;
    class?: string;
  } & Omit<HTMLButtonAttributes, "children" | "class"> &
    Pick<HTMLAnchorAttributes, "href"> = $props();
</script>

{#if href}
  <a
    {href}
    class={twMerge(buttonVariants({ variant }), className)}
    {...rest as HTMLAnchorAttributes}
  >
    {@render children?.()}
  </a>
{:else}
  <button
    {type}
    class={twMerge(buttonVariants({ variant }), className)}
    {...rest}
  >
    {@render children?.()}
  </button>
{/if}
