import { CognitoIdentityProviderClient } from "@aws-sdk/client-cognito-identity-provider";
import { KMSClient } from "@aws-sdk/client-kms";
import { LambdaClient } from "@aws-sdk/client-lambda";
import { S3Client } from "@aws-sdk/client-s3";
import { GetSecretValueCommand, SecretsManagerClient } from "@aws-sdk/client-secrets-manager";
import { SNSClient } from "@aws-sdk/client-sns";
import type { IsoDate } from "@kids-dash/core";
import { z } from "zod";
import { CognitoClientRegistry } from "../adapters/cognito-clients";
import { CognitoDirectory } from "../adapters/cognito-directory";
import { CognitoTokenVerifier } from "../adapters/cognito-token-verifier";
import {
  DynamoChoreStore,
  DynamoClaimStore,
  DynamoCompletionStore,
  DynamoCounterStore,
  DynamoDeviceStore,
  DynamoFamilyStore,
  DynamoFrameWatchStore,
  DynamoIncidentStore,
  DynamoNoteStore,
  DynamoSettingsStore,
  DynamoSnapshotStore,
  DynamoVideoConversionStore,
  Table,
} from "../adapters/dynamo";
import { FfmpegVideoConverter } from "../adapters/ffmpeg-video";
import { GoogleAuth } from "../adapters/google-auth";
import { GoogleCalendarReader, GoogleCalendarWriter } from "../adapters/google-calendar";
import { GoogleDriveMediaReader } from "../adapters/google-drive";
import { KmsSigner } from "../adapters/kms-signer";
import { LambdaVideoQueue } from "../adapters/lambda-video-queue";
import { OpenMeteoReader } from "../adapters/open-meteo";
import { S3PhotoStore } from "../adapters/s3-photo-store";
import { LogNotifier, SnsNotifier } from "../adapters/sns-notifier";
import { TheTriviaApiReader } from "../adapters/trivia-api";
import { WikimediaReader } from "../adapters/wikimedia";
import { AppService } from "../services/app-service";
import { BundleService } from "../services/bundle-service";
import { ChoreService } from "../services/chore-service";
import { CompletionService } from "../services/completion-service";
import { DeviceService } from "../services/device-service";
import { EventService } from "../services/event-service";
import { FamiliesService } from "../services/families-service";
import { FamilyClaims, familyDevices, familyLogger, familyPhotos } from "../services/family-scope";
import { FamilyService } from "../services/family-service";
import { IncidentService } from "../services/incident-service";
import { OAuthService } from "../services/oauth-service";
import { PhotoService } from "../services/photo-service";
import type { Logger, Signer } from "../services/ports";
import { SyncService } from "../services/sync-service";
import { VideoConvertService } from "../services/video-convert";
import { WatchService } from "../services/watch-service";
import { jsonLogger } from "./logger";

/** One family's use cases, over stores that reach only that family's data. */
export interface FamilyServices {
  bundle: BundleService;
  family: FamilyService;
  photos: PhotoService;
  devices: DeviceService;
  completions: CompletionService;
  chores: ChoreService;
  events: EventService;
  incidents: IncidentService;
  sync: SyncService;
  videos: VideoConvertService;
  watch: WatchService;
}

/** Everything a handler can use. Handlers take this, so tests pass fakes. */
export interface Services {
  /** The family registry (operator only). */
  families: FamiliesService;
  /** A family's services; handlers pass the family the caller belongs to. */
  forFamily(familyId: string): FamilyServices;
  /** Checks frame tokens, whichever family they belong to. */
  credentials: DeviceService;
  app: AppService;
  oauth: OAuthService;
  signer: Signer;
  logger: Logger;
}

const Env = z.object({
  TABLE_NAME: z.string().min(1),
  PHOTOS_BUCKET: z.string().min(1),
  SIGNING_KEY_ARN: z.string().min(1),
  GOOGLE_SECRET_ARN: z.string().min(1),
  /** The SNS topic frame alerts go to; without it they are only logged. */
  ALERT_TOPIC_ARN: z.string().min(1).optional(),
  /** The Cognito pool people sign in to for the hosted MCP (OAuth); only the MCP and OAuth functions get it. */
  USER_POOL_ID: z.string().min(1).optional(),
  USER_POOL_LOGIN_URL: z.url().optional(),
  MCP_SCOPE: z.string().min(1).optional(),
  /** The Cognito group (role) an account needs to use the MCP. */
  MCP_GROUP: z.string().min(1).optional(),
  /** The function that converts slideshow videos; without it videos are left out. */
  VIDEO_CONVERTER_FUNCTION: z.string().min(1).optional(),
  /** ffmpeg in the converter's layer. */
  FFMPEG_PATH: z.string().min(1).default("/opt/bin/ffmpeg"),
});

/** Secrets are re-read at most this often, so rotating one needs no deploy. */
const SECRET_TTL_MS = 5 * 60 * 1000;

/** The composition root: the only place adapters meet services. */
export function wire(env: NodeJS.ProcessEnv = process.env): Services {
  const config = Env.parse(env);
  const table = Table.fromEnv(config.TABLE_NAME);
  const clock = { now: () => new Date() };
  const logger = jsonLogger();

  const devices = new DynamoDeviceStore(table);
  const claims = new DynamoClaimStore(table);
  const photoStore = new S3PhotoStore(new S3Client({}), config.PHOTOS_BUCKET);
  const signer = new KmsSigner(new KMSClient({}), config.SIGNING_KEY_ARN);
  const sharedSnapshots = new DynamoSnapshotStore(table);

  const secrets = new SecretsManagerClient({});
  let cached: { value: string | null; at: number } | undefined;
  const googleCredentials = async () => {
    if (cached && Date.now() - cached.at < SECRET_TTL_MS) return cached.value;
    const out = await secrets.send(
      new GetSecretValueCommand({ SecretId: config.GOOGLE_SECRET_ARN }),
    );
    cached = { value: out.SecretString ?? null, at: Date.now() };
    return cached.value;
  };
  const google = new GoogleAuth(googleCredentials);
  const calendarReader = new GoogleCalendarReader(google);
  const calendarWriter = new GoogleCalendarWriter(google);
  const wikimedia = new WikimediaReader();
  const media = new GoogleDriveMediaReader(google);
  const weather = new OpenMeteoReader();
  const trivia = new TheTriviaApiReader();
  const snsClient = config.ALERT_TOPIC_ARN ? new SNSClient({}) : null;
  const lambdaClient = config.VIDEO_CONVERTER_FUNCTION ? new LambdaClient({}) : null;

  const built = new Map<string, FamilyServices>();
  const forFamily = (familyId: string): FamilyServices => {
    const existing = built.get(familyId);
    if (existing) return existing;
    const own = table.forFamily(familyId);
    const log = familyLogger(logger, familyId);
    const settings = new DynamoSettingsStore(own);
    const chores = new DynamoChoreStore(own);
    const notes = new DynamoNoteStore(own);
    const snapshots = new DynamoSnapshotStore(own, table);
    const completions = new DynamoCompletionStore(own);
    const counters = new DynamoCounterStore(own);
    const incidents = new DynamoIncidentStore(own);
    const ownDevices = familyDevices(devices, familyId);
    const photos = familyPhotos(photoStore, familyId);
    const familyClaims = new FamilyClaims(claims, familyId);
    const conversions = new DynamoVideoConversionStore(
      own,
      () => clock.now().toISOString().slice(0, 10) as IsoDate,
    );
    const sync = new SyncService({
      clock,
      settings,
      snapshots,
      devices: ownDevices,
      calendar: calendarReader,
      weather,
      trivia,
      history: wikimedia,
      places: wikimedia,
      media,
      photos,
      conversions,
      videos:
        lambdaClient && config.VIDEO_CONVERTER_FUNCTION
          ? new LambdaVideoQueue(lambdaClient, config.VIDEO_CONVERTER_FUNCTION, familyId)
          : null,
      logger: log,
    });
    const notifier =
      snsClient && config.ALERT_TOPIC_ARN
        ? new SnsNotifier(snsClient, config.ALERT_TOPIC_ARN, familyId)
        : new LogNotifier(log);
    const services: FamilyServices = {
      bundle: new BundleService({
        clock,
        settings,
        chores,
        notes,
        snapshots,
        completions,
        devices: ownDevices,
        signer,
      }),
      family: new FamilyService({
        claims: familyClaims,
        devices: ownDevices,
        settings,
        chores,
        notes,
        snapshots,
        photos,
      }),
      photos: new PhotoService({ settings, photos, snapshots, devices: ownDevices }),
      devices: new DeviceService({
        clock,
        devices: ownDevices,
        family: { claims: familyClaims, settings },
      }),
      completions: new CompletionService({ clock, settings, chores, completions }),
      chores: new ChoreService({ clock, settings, chores, counters, logger: log }),
      events: new EventService({
        clock,
        settings,
        devices: ownDevices,
        calendarWriter,
        counters,
        sync,
        logger: log,
      }),
      incidents: new IncidentService({
        clock,
        devices: ownDevices,
        incidents,
        counters,
        logger: log,
      }),
      sync,
      videos: new VideoConvertService({
        clock,
        converter: new FfmpegVideoConverter(media, config.FFMPEG_PATH),
        photos,
        conversions,
        logger: log,
      }),
      watch: new WatchService({
        clock,
        settings,
        devices: ownDevices,
        incidents,
        watch: new DynamoFrameWatchStore(own),
        notifier,
        logger: log,
      }),
    };
    built.set(familyId, services);
    return services;
  };

  const oauthConfig =
    config.USER_POOL_ID && config.USER_POOL_LOGIN_URL && config.MCP_SCOPE
      ? {
          userPoolId: config.USER_POOL_ID,
          loginBaseUrl: config.USER_POOL_LOGIN_URL,
          scope: config.MCP_SCOPE,
          group: config.MCP_GROUP ?? "dashboard",
        }
      : null;
  const cognitoClient = new CognitoIdentityProviderClient({});
  const oauth = new OAuthService({
    clock,
    config: oauthConfig,
    clients: new CognitoClientRegistry(
      cognitoClient,
      oauthConfig?.userPoolId ?? "",
      oauthConfig?.scope ?? "",
    ),
    tokens: new CognitoTokenVerifier(
      oauthConfig?.userPoolId ?? "us-east-1_none",
      oauthConfig?.scope ?? "",
      logger,
    ),
    directory: new CognitoDirectory(cognitoClient),
  });

  return {
    families: new FamiliesService({ clock, families: new DynamoFamilyStore(table), logger }),
    forFamily,
    credentials: new DeviceService({ clock, devices }),
    app: new AppService({ clock, snapshots: sharedSnapshots, photos: photoStore }),
    oauth,
    signer,
    logger,
  };
}

let services: Services | undefined;

/** Built on first use and reused across warm invocations. */
export function lazyServices(): Services {
  services ??= wire();
  return services;
}
