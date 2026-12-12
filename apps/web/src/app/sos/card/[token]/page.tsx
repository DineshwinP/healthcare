import React from 'react';
import { EmergencyCardClientView } from './client-view';

export default async function EmergencyCardPage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const { token } = await params;
  return <EmergencyCardClientView token={token} />;
}
