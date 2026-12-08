const el = document.getElementById("url");
chrome.storage.sync.get({ url: "http://localhost:5173" }).then(({ url }) => { el.value = url; });
el.addEventListener("change", () => chrome.storage.sync.set({ url: el.value.trim() || "http://localhost:5173" }));
