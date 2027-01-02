import { Card } from '@/components/ui/card';
import { Skeleton, SkeletonGroup } from '@/components/ui/skeleton';

export function CharacterPanelSkeleton() {
  return (
    <Card className="w-full overflow-hidden">
      <SkeletonGroup label="Loading linked characters">
        {Array.from({ length: 2 }, (_, index) => (
          <div
            key={index}
            className="grid grid-cols-[36px_minmax(0,1fr)_96px] items-center gap-3 border-b border-border-soft px-3.5 py-3 last:border-b-0"
          >
            <Skeleton className="size-9 rounded-full" />
            <div className="flex flex-col gap-2">
              <Skeleton className="h-3 w-36 max-w-full" />
              <Skeleton className="h-2.5 w-24 max-w-full" />
            </div>
            <Skeleton className="h-6 w-24" />
          </div>
        ))}
      </SkeletonGroup>
    </Card>
  );
}
