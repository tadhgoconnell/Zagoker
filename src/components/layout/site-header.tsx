import Link from "next/link";
import { Suspense } from "react";
import { HeaderAuth, HeaderAuthFallback } from "@/components/layout/header-auth";
import { Container } from "@/components/ui/container";
import { Logo } from "@/components/ui/logo";
import { mainNav, routes } from "@/config/site";
import { getCurrentUser } from "@/lib/auth/session";

export function SiteHeader() {
  return (
    <header className="sticky top-0 z-40 border-b border-ink-700 bg-ink-950">
      <Container className="flex h-16 items-center justify-between gap-4">
        <Suspense fallback={<Logo className="shrink-0" />}>
          <HeaderLogo />
        </Suspense>

        <nav aria-label="Main" className="hidden items-center gap-0.5 lg:flex xl:gap-1">
          {mainNav.filter((item) => !("topBar" in item && item.topBar === false)).map((item) => (
            <Link
              key={item.href}
              href={item.href}
              className="rounded-lg px-2.5 py-2 text-sm font-medium whitespace-nowrap text-mist transition-colors hover:bg-ink-700 hover:text-cream xl:px-3.5"
            >
              {item.label}
            </Link>
          ))}
        </nav>

        <Suspense fallback={<HeaderAuthFallback />}>
          <HeaderAuth />
        </Suspense>
      </Container>
    </header>
  );
}

/** Signed-in players go to the lobby from the logo; visitors to the home page. */
async function HeaderLogo() {
  const user = await getCurrentUser();
  return <Logo className="shrink-0" href={user ? routes.lobby : routes.home} />;
}
