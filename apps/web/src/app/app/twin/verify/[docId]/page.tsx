import React from 'react';
import { VerifyTwinDocumentClientView } from './client-view';

export default async function VerifyTwinDocumentPage({
  params,
}: {
  params: Promise<{ docId: string }>;
}) {
  const { docId } = await params;
  return <VerifyTwinDocumentClientView docId={docId} />;
}
