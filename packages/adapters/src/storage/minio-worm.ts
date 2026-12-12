import {
  CreateBucketCommand,
  GetObjectCommand,
  HeadBucketCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';

export class MinioWormStorage {
  private readonly client: S3Client;
  public readonly clinicalBucket: string;
  public readonly auditWormBucket: string;
  private initialized = false;

  constructor(options?: {
    endpoint?: string;
    accessKey?: string;
    secretKey?: string;
    clinicalBucket?: string;
    auditWormBucket?: string;
  }) {
    this.client = new S3Client({
      endpoint: options?.endpoint ?? process.env.MINIO_ENDPOINT ?? 'http://localhost:9000',
      region: 'ap-south-1', // India region (INV-10)
      forcePathStyle: true,
      credentials: {
        accessKeyId: options?.accessKey ?? process.env.MINIO_ACCESS_KEY ?? 'aarogya_minio',
        secretAccessKey: options?.secretKey ?? process.env.MINIO_SECRET_KEY ?? 'aarogya_minio_dev',
      },
    });
    this.clinicalBucket = options?.clinicalBucket ?? process.env.MINIO_CLINICAL_BUCKET ?? 'aarogya-clinical-docs';
    this.auditWormBucket = options?.auditWormBucket ?? process.env.MINIO_AUDIT_WORM_BUCKET ?? 'aarogya-ict-audit-worm';
  }

  async ensureBuckets(): Promise<void> {
    if (this.initialized) return;
    await this.ensureSingleBucket(this.clinicalBucket, false);
    await this.ensureSingleBucket(this.auditWormBucket, true);
    this.initialized = true;
  }

  private async ensureSingleBucket(bucket: string, objectLock: boolean): Promise<void> {
    try {
      await this.client.send(new HeadBucketCommand({ Bucket: bucket }));
    } catch {
      try {
        await this.client.send(
          new CreateBucketCommand({
            Bucket: bucket,
            ...(objectLock ? { ObjectLockEnabledForBucket: true } : {}),
          }),
        );
      } catch {
        // Ignore race if created concurrently
      }
    }
  }

  async putEncryptedClinicalObject(key: string, ciphertext: Buffer): Promise<void> {
    await this.ensureBuckets();
    await this.client.send(
      new PutObjectCommand({
        Bucket: this.clinicalBucket,
        Key: key,
        Body: ciphertext,
        ContentType: 'application/octet-stream',
        ServerSideEncryption: 'AES256',
      }),
    );
  }

  async getEncryptedClinicalObject(key: string): Promise<Buffer> {
    await this.ensureBuckets();
    const res = await this.client.send(
      new GetObjectCommand({
        Bucket: this.clinicalBucket,
        Key: key,
      }),
    );
    const bytes = await res.Body?.transformToByteArray();
    if (!bytes) {
      throw new Error(`Missing encrypted clinical object: ${key}`);
    }
    return Buffer.from(bytes);
  }

  async putWormAuditLog(key: string, payloadJson: string, retainDays = 180): Promise<{ retainUntil: Date }> {
    await this.ensureBuckets();
    const retainUntil = new Date(Date.now() + retainDays * 24 * 60 * 60 * 1000);
    await this.client.send(
      new PutObjectCommand({
        Bucket: this.auditWormBucket,
        Key: key,
        Body: Buffer.from(payloadJson, 'utf8'),
        ContentType: 'application/json',
        Metadata: {
          'retention-days': String(retainDays),
          'retain-until': retainUntil.toISOString(),
          'region-code': 'IN',
        },
      }),
    );
    return { retainUntil };
  }
}
