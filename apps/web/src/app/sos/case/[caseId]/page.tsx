import React from 'react';
import { SosCaseClientView } from './client-view';

export default async function SosCasePage({
  params,
}: {
  params: Promise<{ caseId: string }>;
}) {
  const { caseId } = await params;
  return <SosCaseClientView caseId={caseId} />;
}
