import { useEffect } from 'react';
import { DashboardField3D } from './index';
import { SilentSceneSuspense } from './SceneSuspense';
import { setDashboardFocus } from './dashboardScene';

/** Sends the selected root cause and its issue keys to the shared dashboard 3D layer. */
export function DashboardField({ focusId, links }: { focusId: string | null; links: string[] }) {
  const linkKey = links.join('|');
  useEffect(() => {
    setDashboardFocus(focusId, linkKey ? linkKey.split('|') : []);
  }, [focusId, linkKey]);

  return (
    <SilentSceneSuspense>
      <DashboardField3D />
    </SilentSceneSuspense>
  );
}
