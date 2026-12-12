import type { EdgeExtractionItem, EdgeInferencePort } from '@aarogyatwin/contracts';

export class MockMedGemmaAdapter implements EdgeInferencePort {
  private customResponder?: (params: { documentId: string; mimeType: string; bytes: Uint8Array }) => EdgeExtractionItem[];

  setCustomResponder(
    responder: (params: { documentId: string; mimeType: string; bytes: Uint8Array }) => EdgeExtractionItem[],
  ): void {
    this.customResponder = responder;
  }

  async extractDocument(params: {
    documentId: string;
    mimeType: string;
    bytes: Uint8Array;
  }): Promise<{ modelVersion: string; extractions: EdgeExtractionItem[] }> {
    if (this.customResponder) {
      return {
        modelVersion: 'medgemma-2-e4b-mock',
        extractions: this.customResponder(params),
      };
    }

    const decoded = Buffer.from(params.bytes).toString('utf8');
    try {
      const parsed = JSON.parse(decoded) as { extractions?: EdgeExtractionItem[] };
      if (Array.isArray(parsed.extractions)) {
        return {
          modelVersion: 'medgemma-2-e4b-mock',
          extractions: parsed.extractions,
        };
      }
    } catch {
      // Fall through to deterministic default sample extraction
    }

    return {
      modelVersion: 'medgemma-2-e4b-mock',
      extractions: [
        {
          pageNum: 1,
          bbox: { x: 0.12, y: 0.24, w: 0.65, h: 0.08, rotation: 0 },
          verbatimText: 'Tab Glycomet 500mg OD after breakfast',
          candidateSalt: 'NFI-MET-500',
          strength: '500mg',
          doseValue: '1',
          doseUnit: 'tablet',
          route: 'ORAL',
          frequency: 'OD',
          confidence: 0.94,
        },
      ],
    };
  }
}
