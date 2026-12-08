import type { Metadata } from "next";
import { Suspense } from "react";
import { CasinoTableClient } from "@/components/casino/table/casino-table-client";
import { Container } from "@/components/ui/container";
import { requireUser } from "@/lib/auth/session";

export const metadata: Metadata = { title: "Casino table", robots: { index: false } };

export default function CasinoTablePage(props: PageProps<"/casino/[id]">) {
  return (
    <Container className="py-6 sm:py-10">
      <Suspense
        fallback={
          <div className="flex justify-center py-24" aria-busy="true">
            <div className="size-10 animate-spin rounded-full border-2 border-accent-400/30 border-t-accent-400" />
          </div>
        }
      >
        <Table params={props.params} searchParams={props.searchParams} />
      </Suspense>
    </Container>
  );
}

async function Table({
  params,
  searchParams,
}: {
  params: PageProps<"/casino/[id]">["params"];
  searchParams: PageProps<"/casino/[id]">["searchParams"];
}) {
  const { id } = await params;
  const user = await requireUser(`/casino/${id}`);
  const autoSit = (await searchParams).sit === "1";
  return <CasinoTableClient tableId={id} userId={user.id} autoSit={autoSit} />;
}
