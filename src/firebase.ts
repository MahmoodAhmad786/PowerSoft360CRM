import { FirebaseError, getApps, initializeApp } from 'firebase/app';
import {
  createUserWithEmailAndPassword,
  getAuth,
  GoogleAuthProvider,
  signInWithEmailAndPassword,
  signOut,
} from 'firebase/auth';
import {
  doc,
  getDocFromServer,
  getFirestore,
  initializeFirestore,
  persistentLocalCache,
  persistentMultipleTabManager,
} from 'firebase/firestore';
import firebaseConfig from '../firebase-applet-config.json';

const app = initializeApp(firebaseConfig);

function createFirestoreInstance() {
  try {
    return initializeFirestore(
      app,
      {
        localCache: persistentLocalCache({
          tabManager: persistentMultipleTabManager(),
        }),
      },
      firebaseConfig.firestoreDatabaseId
    );
  } catch {
    return getFirestore(app, firebaseConfig.firestoreDatabaseId);
  }
}

export const db = createFirestoreInstance();
export const auth = getAuth(app);
export const authPersistenceReady = Promise.resolve();
export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

export const FIREBASE_PROJECT_ID = firebaseConfig.projectId;
export const APP_AUTH_DOMAIN = 'axiomledger.app';

const PROVISION_APP_NAME = 'powercrm-employee-auth-provisioner';

export async function provisionFirebaseAppAuthUser(
  identifier: string,
  password: string
): Promise<{
  authUid?: string;
  status: 'created' | 'verified_existing' | 'password_mismatch' | 'provider_disabled' | 'error';
  message?: string;
}> {
  const email = resolveAppLoginEmail(identifier);
  if (!email || !password || password.length < 6) {
    return { status: 'error', message: 'Valid username and 6+ character password required.' };
  }

  const secondaryApp =
    getApps().find((a) => a.name === PROVISION_APP_NAME) ||
    initializeApp(firebaseConfig, PROVISION_APP_NAME);
  const secondaryAuth = getAuth(secondaryApp);

  try {
    const cred = await createUserWithEmailAndPassword(secondaryAuth, email, password);
    const uid = cred.user.uid;
    await signOut(secondaryAuth).catch(() => {});
    return { authUid: uid, status: 'created' };
  } catch (err) {
    if (err instanceof FirebaseError) {
      if (err.code === 'auth/email-already-in-use') {
        try {
          const cred = await signInWithEmailAndPassword(secondaryAuth, email, password);
          const uid = cred.user.uid;
          await signOut(secondaryAuth).catch(() => {});
          return { authUid: uid, status: 'verified_existing' };
        } catch (signInErr) {
          await signOut(secondaryAuth).catch(() => {});
          if (
            signInErr instanceof FirebaseError &&
            (signInErr.code === 'auth/operation-not-allowed' ||
              signInErr.code === 'auth/admin-restricted-operation')
          ) {
            return { status: 'provider_disabled', message: signInErr.message };
          }
          return {
            status: 'password_mismatch',
            message:
              'This User ID already has an active direct mobile login password. To change the direct mobile password without Gmail, assign a new Mobile User ID or reset it in Firebase Auth.',
          };
        }
      }
      if (
        err.code === 'auth/operation-not-allowed' ||
        err.code === 'auth/admin-restricted-operation'
      ) {
        return { status: 'provider_disabled', message: err.message };
      }
      return { status: 'error', message: err.message };
    }
    return { status: 'error', message: err instanceof Error ? err.message : 'Provisioning failed.' };
  }
}

export function normalizeAppUsername(identifier: string): string {
  const clean = (identifier || '').trim().toLowerCase();
  if (!clean) return '';
  const suffix = `@${APP_AUTH_DOMAIN}`;
  const stripped = clean.endsWith(suffix) ? clean.slice(0, clean.length - suffix.length) : clean;
  return stripped.replace(/[^a-z0-9._@-]/g, '');
}

export function appCredentialDocId(identifier: string): string {
  const clean = normalizeAppUsername(identifier);
  if (!clean) return '';
  const encoded = clean
    .replace(/_/g, '_u')
    .replace(/\./g, '_d')
    .replace(/@/g, '_a')
    .replace(/[^a-z0-9_-]/g, '');
  return encoded ? `cred_${encoded}`.slice(0, 128) : '';
}

export function resolveAppLoginEmail(identifier: string): string {
  const clean = (identifier || '').trim().toLowerCase();
  if (!clean) return '';
  if (clean.includes('@')) return clean;
  const local = clean.replace(/[^a-z0-9._-]/g, '');
  if (!local) return '';
  return `${local}@${APP_AUTH_DOMAIN}`;
}

export function formatDisplayUsername(emailOrUsername?: string | null): string {
  const clean = (emailOrUsername || '').trim();
  if (!clean) return '';
  const suffix = `@${APP_AUTH_DOMAIN}`;
  if (clean.toLowerCase().endsWith(suffix)) {
    return clean.slice(0, clean.length - suffix.length);
  }
  return clean;
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function hexToBytes(hex: string): Uint8Array<ArrayBuffer> {
  const clean = hex.trim();
  const buffer = new ArrayBuffer(Math.floor(clean.length / 2));
  const out = new Uint8Array(buffer);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

export async function hashAppPassword(
  password: string,
  existingSaltHex?: string
): Promise<{ saltHex: string; hashHex: string }> {
  if (!password || password.length < 6) {
    throw new Error('Password must be at least 6 characters long.');
  }
  if (!globalThis.crypto?.subtle) {
    throw new Error('Secure Web Crypto API is required in this browser.');
  }

  let saltBytes: Uint8Array<ArrayBuffer>;
  if (existingSaltHex) {
    saltBytes = hexToBytes(existingSaltHex);
  } else {
    saltBytes = new Uint8Array(new ArrayBuffer(16));
    globalThis.crypto.getRandomValues(saltBytes);
  }

  const encoder = new TextEncoder();
  const keyMaterial = await globalThis.crypto.subtle.importKey(
    'raw',
    encoder.encode(password) as Uint8Array<ArrayBuffer>,
    'PBKDF2',
    false,
    ['deriveBits']
  );

  const derivedBits = await globalThis.crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      salt: saltBytes,
      iterations: 100000,
      hash: 'SHA-256',
    },
    keyMaterial,
    256
  );

  return {
    saltHex: bytesToHex(saltBytes),
    hashHex: bytesToHex(new Uint8Array(derivedBits)),
  };
}

export async function verifyAppPassword(
  password: string,
  saltHex: string,
  expectedHashHex: string
): Promise<boolean> {
  if (!password || !saltHex || !expectedHashHex) return false;
  if (!globalThis.crypto?.subtle) return false;

  const saltBytes = hexToBytes(saltHex);
  const encoder = new TextEncoder();
  const keyMaterial = await globalThis.crypto.subtle.importKey(
    'raw',
    encoder.encode(password) as Uint8Array<ArrayBuffer>,
    'PBKDF2',
    false,
    ['deriveBits']
  );

  const derivedBits = await globalThis.crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      salt: saltBytes,
      iterations: 100000,
      hash: 'SHA-256',
    },
    keyMaterial,
    256
  );

  const computedHex = bytesToHex(new Uint8Array(derivedBits));
  if (computedHex.length !== expectedHashHex.length) return false;
  let diff = 0;
  for (let i = 0; i < computedHex.length; i++) {
    diff |= computedHex.charCodeAt(i) ^ expectedHashHex.charCodeAt(i);
  }
  return diff === 0;
}

export function mapAuthErrorMessage(err: unknown): string {
  if (err instanceof FirebaseError) {
    switch (err.code) {
      case 'auth/popup-closed-by-user':
      case 'auth/cancelled-popup-request':
        return 'Google connection popup was closed before completing. Please try again.';
      case 'auth/popup-blocked':
        return 'Browser blocked the Google sign-in popup. Please allow popups for this site and retry.';
      case 'auth/invalid-credential':
      case 'auth/wrong-password':
      case 'auth/user-not-found':
        return 'Invalid Employee User ID or password. Please verify your credentials or contact HR.';
      case 'auth/operation-not-allowed':
      case 'auth/admin-restricted-operation':
        return 'Direct User ID & Password sign-in is not yet enabled in Firebase Console (Authentication -> Sign-in method -> Email/Password). Please ask your Administrator to enable it.';
      case 'auth/too-many-requests':
        return 'Too many attempts. Please wait a moment and try again.';
      default:
        return err.message;
    }
  }
  return err instanceof Error ? err.message : 'Authentication failed.';
}

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error:', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

export async function testConnection(): Promise<boolean> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return false;
  }
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
    return true;
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Firestore connection failed: client is offline.');
      return false;
    }
    return true;
  }
}

