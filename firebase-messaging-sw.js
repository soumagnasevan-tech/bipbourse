// Service worker de BipBourse : reçoit les notifications même quand l'appli est fermée.
importScripts("https://www.gstatic.com/firebasejs/13.5.1/firebase-app-compat.js");
importScripts("https://www.gstatic.com/firebasejs/13.5.1/firebase-messaging-compat.js");

firebase.initializeApp({
  apiKey: "AIzaSyDXRJlzhqSjfeD_QS4rbrVgCR0Yq8crSpA",
  authDomain: "bipbourse-a7d7c.firebaseapp.com",
  projectId: "bipbourse-a7d7c",
  storageBucket: "bipbourse-a7d7c.firebasestorage.app",
  messagingSenderId: "91290447837",
  appId: "1:91290447837:web:051b9dff7261d549d21034",
});
// Les messages du robot contiennent déjà le titre et le texte :
// Firebase affiche la notification tout seul, et l'ouvre au bon endroit quand on la touche.
firebase.messaging();

// Pastille rouge sur l'icône BipBourse : le nombre de bips pas encore lus dans le centre de notifications.
self.addEventListener("push", (e) => {
  e.waitUntil(new Promise((ok) => setTimeout(ok, 800))
    .then(() => self.registration.getNotifications())
    .then((n) => self.navigator.setAppBadge ? self.navigator.setAppBadge(Math.max(1, n.length)) : null)
    .catch(() => {}));
});

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));
