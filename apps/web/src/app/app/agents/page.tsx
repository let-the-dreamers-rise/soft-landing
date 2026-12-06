'use client';

import { AgentsBoard } from '@/components/agents/AgentsBoard';
import { PageHead } from '@/components/app/ui';

export default function AppAgentsPage() {
  return (
    <>
      <PageHead
        eyebrow="Rescuers"
        title="The agents competing to save you"
        sub="Five independent liquidator agents run against the pool around the clock. Each one has its own strategy, wallet and ledger on Hedera. They earn only when they win a rescue, so the cheapest honest bid wins and you keep the rest."
      />
      <AgentsBoard />
    </>
  );
}
