import PropTypes from "prop-types";
import { cn } from "@/shared/utils/cn";

const SOURCES = {
  // White wordmark — for dark backgrounds
  dark: "/brand/logo-dark.png",
  // Dark wordmark — for light backgrounds
  light: "/brand/logo-light.png",
};

/**
 * Theme-aware brand logo. Both variants are rendered and toggled with the `dark:`
 * class variant, so it follows the selected theme (light / dark / system) without
 * a hydration flash. Pass `variant="dark" | "light"` to force one (e.g. landing
 * page, which is always dark).
 */
export default function Logo({ className, variant = "auto", alt = "ProAI" }) {
  if (variant !== "auto") {
    // eslint-disable-next-line @next/next/no-img-element
    return <img src={SOURCES[variant]} alt={alt} className={cn("h-auto w-auto", className)} />;
  }
  return (
    <>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={SOURCES.light} alt={alt} className={cn("h-auto w-auto dark:hidden", className)} />
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={SOURCES.dark} alt={alt} className={cn("hidden h-auto w-auto dark:block", className)} />
    </>
  );
}

Logo.propTypes = {
  className: PropTypes.string,
  variant: PropTypes.oneOf(["auto", "dark", "light"]),
  alt: PropTypes.string,
};
