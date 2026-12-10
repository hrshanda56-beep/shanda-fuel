import { LoadingState } from '@/design-system/primitives';

export default function Loading() {
  return (
    <div className="my-shift" aria-busy="true">
      <LoadingState label="Loading your shift" size="page" />
    </div>
  );
}
