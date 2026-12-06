import { initializeApp, type FirebaseApp } from "firebase/app";
import { GoogleAuthProvider, getAuth, onAuthStateChanged, signInWithPopup, signOut, type User } from "firebase/auth";
import { getFirestore, type Firestore } from "firebase/firestore";

const env = import.meta.env;
export const firebaseConfigured = !!env.VITE_FIREBASE_API_KEY && !!env.VITE_FIREBASE_PROJECT_ID;

let app: FirebaseApp | null = null;
let db: Firestore | null = null;

export function firebase() {
  if (!firebaseConfigured) return null;
  if (!app) {
    app = initializeApp({
      apiKey: env.VITE_FIREBASE_API_KEY,
      authDomain: env.VITE_FIREBASE_AUTH_DOMAIN || `${env.VITE_FIREBASE_PROJECT_ID}.firebaseapp.com`,
      projectId: env.VITE_FIREBASE_PROJECT_ID,
      appId: env.VITE_FIREBASE_APP_ID,
    });
    db = getFirestore(app);
  }
  return { app, db: db!, auth: getAuth(app) };
}

export function watchUser(cb: (u: User | null) => void) {
  const fb = firebase();
  if (!fb) { cb(null); return () => {}; }
  return onAuthStateChanged(fb.auth, cb);
}

export async function login() {
  const fb = firebase();
  if (fb) await signInWithPopup(fb.auth, new GoogleAuthProvider());
}

export async function logout() {
  const fb = firebase();
  if (fb) await signOut(fb.auth);
}
