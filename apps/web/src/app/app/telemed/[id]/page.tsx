import React from 'react';
import { TelemedClientView } from './client-view';

export default async function TelemedRoomPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  return <TelemedClientView sessionOrDoctorId={id} />;
}
