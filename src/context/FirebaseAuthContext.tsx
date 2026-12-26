import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import {
  EmailAuthProvider,
  onAuthStateChanged,
  reauthenticateWithCredential,
  sendEmailVerification,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signOut,
  updatePassword,
  type User,
} from 'firebase/auth';
import { doc, getDoc } from 'firebase/firestore';
import {
  auth,
  BOOTSTRAP_ADMIN_EMAIL,
  BOOTSTRAP_ADMIN_UID,
  db,
} from '../firebase';

export type AuthActionError =
  | 'INVALID_CREDENTIALS'
  | 'UNAUTHORIZED'
  | 'TOO_MANY_REQUESTS'
  | 'NETWORK'
  | 'WRONG_PASSWORD'
  | 'WEAK_PASSWORD'
  | 'OPERATION_NOT_ALLOWED'
  | 'USER_NOT_FOUND'
  | 'REQUIRES_RECENT_LOGIN'
  | 'FAILED';

export interface AuthActionResult {
  ok: boolean;
  error?: AuthActionError;
}

export interface FirebaseAuthContextValue {
  user: User | null;
  authReady: boolean;
  isAdmin: boolean;
  isCheckingAdmin: boolean;
  signInWithEmail: (email: string, password: string) => Promise<AuthActionResult>;
  changeAdminPassword: (
    currentPassword: string,
    newPassword: string
  ) => Promise<AuthActionResult>;
  sendAdminPasswordReset: (email: string) => Promise<AuthActionResult>;
  sendAdminVerificationEmail: () => Promise<AuthActionResult>;
  signOutAdmin: () => Promise<void>;
}

const FirebaseAuthContext = createContext<FirebaseAuthContextValue | null>(null);

function mapFirebaseAuthError(err: unknown): AuthActionError {
  const code =
    err && typeof err === 'object' && 'code' in err
      ? String((err as { code?: unknown }).code)
      : '';
  switch (code) {
    case 'auth/invalid-credential':
    case 'auth/invalid-login-credentials':
    case 'auth/invalid-email':
      return 'INVALID_CREDENTIALS';
    case 'auth/wrong-password':
      return 'WRONG_PASSWORD';
    case 'auth/user-not-found':
      return 'USER_NOT_FOUND';
    case 'auth/weak-password':
      return 'WEAK_PASSWORD';
    case 'auth/too-many-requests':
      return 'TOO_MANY_REQUESTS';
    case 'auth/network-request-failed':
      return 'NETWORK';
    case 'auth/operation-not-allowed':
      return 'OPERATION_NOT_ALLOWED';
    case 'auth/requires-recent-login':
      return 'REQUIRES_RECENT_LOGIN';
    default:
      return 'FAILED';
  }
}

function isPasswordProvider(user: User): boolean {
  return user.providerData.some((p) => p.providerId === 'password');
}

async function checkIsAdminUser(user: User | null): Promise<boolean> {
  if (!user) return false;
  if (user.uid === BOOTSTRAP_ADMIN_UID) {
    return true;
  }
  const trustedSession = user.emailVerified || isPasswordProvider(user);
  if (!trustedSession) return false;
  if (user.email?.toLowerCase() === BOOTSTRAP_ADMIN_EMAIL.toLowerCase()) {
    return true;
  }
  try {
    const snap = await getDoc(doc(db, 'admins', user.uid));
    return snap.exists();
  } catch {
    return false;
  }
}

export function FirebaseAuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [isAdmin, setIsAdmin] = useState(false);
  const [isCheckingAdmin, setIsCheckingAdmin] = useState(false);

  useEffect(() => {
    let active = true;
    const unsubscribe = onAuthStateChanged(auth, (nextUser) => {
      if (!active) return;
      setUser(nextUser);
      if (!nextUser) {
        setIsAdmin(false);
        setIsCheckingAdmin(false);
        setAuthReady(true);
        return;
      }
      setIsCheckingAdmin(true);
      void checkIsAdminUser(nextUser).then((allowed) => {
        if (!active) return;
        setIsAdmin(allowed);
        setIsCheckingAdmin(false);
        setAuthReady(true);
      });
    });
    return () => {
      active = false;
      unsubscribe();
    };
  }, []);

  const signInWithEmail = useCallback(
    async (email: string, password: string): Promise<AuthActionResult> => {
      try {
        const cred = await signInWithEmailAndPassword(auth, email.trim(), password);
        const allowed = await checkIsAdminUser(cred.user);
        if (!allowed) {
          await signOut(auth);
          setIsAdmin(false);
          return { ok: false, error: 'UNAUTHORIZED' };
        }
        setIsAdmin(true);
        return { ok: true };
      } catch (err) {
        return { ok: false, error: mapFirebaseAuthError(err) };
      }
    },
    []
  );

  const changeAdminPassword = useCallback(
    async (currentPassword: string, newPassword: string): Promise<AuthActionResult> => {
      const currentUser = auth.currentUser;
      if (!currentUser || !currentUser.email) {
        return { ok: false, error: 'UNAUTHORIZED' };
      }
      try {
        const credential = EmailAuthProvider.credential(currentUser.email, currentPassword);
        await reauthenticateWithCredential(currentUser, credential);
        await updatePassword(currentUser, newPassword);
        return { ok: true };
      } catch (err) {
        return { ok: false, error: mapFirebaseAuthError(err) };
      }
    },
    []
  );

  const sendAdminPasswordReset = useCallback(
    async (email: string): Promise<AuthActionResult> => {
      try {
        await sendPasswordResetEmail(auth, email.trim());
        return { ok: true };
      } catch (err) {
        return { ok: false, error: mapFirebaseAuthError(err) };
      }
    },
    []
  );

  const sendAdminVerificationEmail = useCallback(async (): Promise<AuthActionResult> => {
    const currentUser = auth.currentUser;
    if (!currentUser) return { ok: false, error: 'UNAUTHORIZED' };
    try {
      await sendEmailVerification(currentUser);
      return { ok: true };
    } catch (err) {
      return { ok: false, error: mapFirebaseAuthError(err) };
    }
  }, []);

  const signOutAdmin = useCallback(async () => {
    await signOut(auth);
    setIsAdmin(false);
  }, []);

  const value = useMemo<FirebaseAuthContextValue>(
    () => ({
      user,
      authReady,
      isAdmin,
      isCheckingAdmin,
      signInWithEmail,
      changeAdminPassword,
      sendAdminPasswordReset,
      sendAdminVerificationEmail,
      signOutAdmin,
    }),
    [
      user,
      authReady,
      isAdmin,
      isCheckingAdmin,
      signInWithEmail,
      changeAdminPassword,
      sendAdminPasswordReset,
      sendAdminVerificationEmail,
      signOutAdmin,
    ]
  );

  return (
    <FirebaseAuthContext.Provider value={value}>
      {children}
    </FirebaseAuthContext.Provider>
  );
}

export function useFirebaseAuth(): FirebaseAuthContextValue {
  const ctx = useContext(FirebaseAuthContext);
  if (!ctx) {
    throw new Error('useFirebaseAuth must be used within FirebaseAuthProvider');
  }
  return ctx;
}
