import { Skeleton } from "@/components/ui/skeleton";
export default function LoadingClaims() {
  return (
    <main
      aria-label="Loading ownership claims"
      aria-busy="true"
      className="mx-auto max-w-5xl space-y-4 p-6"
    >
      <Skeleton className="h-12 w-56" />
      <Skeleton className="h-32 w-full" />
      <Skeleton className="h-32 w-full" />
    </main>
  );
}
