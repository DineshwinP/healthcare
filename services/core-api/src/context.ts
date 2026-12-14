import type {
  EdgeInferencePort,
  MapsRoutingPort,
  PQCKeySignerPort,
  PaymentGatewayPort,
  TelephonyBridgePort,
} from '@aarogyatwin/contracts';
import {
  MedGemma2Adapter,
  MinioWormStorage,
  MockGatewayAdapter,
  MockMapsAdapter,
  MockTelephonyAdapter,
  NoblePQCAdapter,
} from '@aarogyatwin/adapters';
import type { Redis } from 'ioredis';
import type { WsHub } from './ws/hub.js';

export interface CoreApiServices {
  maps: MapsRoutingPort;
  telephony: TelephonyBridgePort;
  edgeAi: EdgeInferencePort;
  payments: PaymentGatewayPort;
  pqc: PQCKeySignerPort;
  storage: MinioWormStorage;
  redis: Redis | null;
  wsHub: WsHub;
}

export function createDefaultServices(
  wsHub: WsHub,
  overrides?: Partial<CoreApiServices>,
): CoreApiServices {
  return {
    maps: overrides?.maps ?? new MockMapsAdapter(),
    telephony: overrides?.telephony ?? new MockTelephonyAdapter(),
    edgeAi: overrides?.edgeAi ?? new MedGemma2Adapter(),
    payments: overrides?.payments ?? new MockGatewayAdapter(),
    pqc: overrides?.pqc ?? new NoblePQCAdapter(),
    storage: overrides?.storage ?? new MinioWormStorage(),
    redis: overrides?.redis ?? null,
    wsHub,
  };
}
