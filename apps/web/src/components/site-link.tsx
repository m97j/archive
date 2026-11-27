import type { AnchorHTMLAttributes } from "react";
import Link from "next/link";

interface SiteLinkProps extends Pick<
  AnchorHTMLAttributes<HTMLAnchorElement>,
  | "aria-current"
  | "aria-keyshortcuts"
  | "aria-label"
  | "children"
  | "className"
  | "hrefLang"
  | "title"
> {
  href?: string | undefined;
  preview?: boolean;
  onClick?: (() => void) | undefined;
}

export function SiteLink({ href, preview, onClick, ...attributes }: SiteLinkProps) {
  if (!href || preview) return <a {...attributes} aria-disabled="true" role="link" />;
  if (href.startsWith("/"))
    return <Link {...attributes} href={href} {...(onClick ? { onClick } : {})} />;
  return <a {...attributes} href={href} onClick={onClick} />;
}
