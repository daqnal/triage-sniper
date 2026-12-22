// Runs inside the ServiceNow tab and owns the refresh timer.
// A page timer fires on time; chrome.alarms has a 30-second floor and can be
// delayed while the service worker sleeps.
(() => {
  let countdownStarted = false;
  let paused = false;
  let alertSettingsLoaded = false;
  let flashNewTickets = true;
  let soundEffects = true;
  let ticketTable;
  const processedRows = new WeakSet();

  function flashTicket(ticketRow) {
    const flashes = [...ticketRow.cells].map((cell) => {
      const originalColor = getComputedStyle(cell).backgroundColor;
      return cell.animate([
        { backgroundColor: originalColor },
        { backgroundColor: "#ff2222" },
        { backgroundColor: originalColor }
      ], {
        duration: 700,
        iterations: 6
      }).finished;
    });
    // Color the cells once the flash ends: Chrome may not repaint animated
    // cells for a color set on their row.
    Promise.all(flashes).then(() => highlightTicket(ticketRow), () => {});
  }

  function highlightTicket(ticketRow) {
    for (const cell of ticketRow.cells) {
      // Same color as ServiceNow's cell hover.
      cell.style.backgroundColor = "rgb(var(--now-color--primary-0, 221, 237, 233))";
    }
  }

  const ticketSounds = ["boom.mp3", "emergency.mp3", "pipe.mp3", "blah_blah_blah.mp3", "cave.mp3", "dial_up.mp3", "discord.mp3", "FAHH.mp3", "fortnite.mp3", "i_am_the_angry_pumpkin.mp3", "lego_breaking.mp3", "windows_usb.mp3", "xp.mp3"];

  function playRandomTicketSound() {
    const sound = ticketSounds[Math.floor(Math.random() * ticketSounds.length)];
    const audio = new Audio(chrome.runtime.getURL(`assets/sfx/${sound}`));
    audio.play().catch((error) => {
      console.warn("Unable to play the new-ticket sound: " + sound, error);
    });
  }

  function onNewTicket(ticketRow) {
    if (countdownStarted && !paused && flashNewTickets) {
      flashTicket(ticketRow);
    }
  }

  function isStateHeader(cell) {
    return [
      cell.textContent,
      cell.getAttribute("data-column-name"),
      cell.getAttribute("name"),
      cell.getAttribute("aria-label"),
      cell.getAttribute("title")
    ].some((value) => value?.trim().toLowerCase() === "state");
  }

  function scanTickets(table, processedRows) {
    if (!countdownStarted || paused || !alertSettingsLoaded) return;

    let newTicket = false;

    const headerRow = table.querySelector("thead tr") ||
      [...table.querySelectorAll("tr")].find((row) => row.querySelector("th"));
    const stateColumn = headerRow
      ? [...headerRow.cells].findIndex(isStateHeader)
      : -1;
    const rows = table.querySelectorAll("tbody tr");

    for (const row of rows) {
      const stateCell = stateColumn >= 0
        ? row.cells[stateColumn]
        : row.querySelector(
          "td[data-column-name='state'], td[data-field='state'], td[name='state']"
        );
      if (stateCell?.textContent.trim().toLowerCase() !== "new" ||
          processedRows.has(row)) {
        continue;
      }

      processedRows.add(row);
      onNewTicket(row);
      newTicket = true;
    }

    if (newTicket && soundEffects) {
      playRandomTicketSound();
    }
  }

  function watchTickets() {
    if (window.__triageTicketWatcher) return;

    function observeTable(table) {
      ticketTable = table;
      const observer = new MutationObserver(() => scanTickets(table, processedRows));
      observer.observe(table, { childList: true, subtree: true, characterData: true });
      scanTickets(table, processedRows);
      return observer;
    }

    const table = document.getElementById("incident_table");
    if (table) {
      window.__triageTicketWatcher = observeTable(table);
      return;
    }

    const pageObserver = new MutationObserver(() => {
      const loadedTable = document.getElementById("incident_table");
      if (!loadedTable) return;

      pageObserver.disconnect();
      window.__triageTicketWatcher = observeTable(loadedTable);
    });
    window.__triageTicketWatcher = pageObserver;
    pageObserver.observe(document.documentElement, { childList: true, subtree: true });
  }

  watchTickets();

  if (window.__triageSniper) {
    window.__triageSniper.sync();
    return;
  }

  let timer;
  let watcher;
  let targetUrl = null;

  const onTargetPage = () => location.href.split("#")[0] === targetUrl;

  function stop() {
    clearTimeout(timer);
    clearInterval(watcher);
    targetUrl = null;
    countdownStarted = false;
    paused = false;
  }

  async function sync() {
    stop();
    let res;
    try {
      res = await chrome.runtime.sendMessage({ action: "hello" });
    } catch {
      return;
    }
    if (!res?.intervalMs) return;

    countdownStarted = true;
    targetUrl = res.url;
    if (ticketTable) scanTickets(ticketTable, processedRows);
    // The ticket list can sit in an iframe; only the top page runs the timer.
    if (window !== window.top) return;
    timer = setTimeout(() => location.reload(), res.intervalMs);

    // ServiceNow can change the URL without a page load. Pause when you leave
    // the page, and start a fresh countdown when you come back.
    watcher = setInterval(() => {
      if (!paused && !onTargetPage()) {
        paused = true;
        clearTimeout(timer);
      } else if (paused && onTargetPage()) {
        sync();
      }
    }, 1000);
  }

  chrome.runtime.onMessage.addListener((message) => {
    if (message.action === "stop") stop();
  });

  chrome.storage.onChanged.addListener((changes, areaName) => {
    if (areaName !== "local") return;
    if (changes.flashNewTickets) {
      flashNewTickets = changes.flashNewTickets.newValue !== false;
    }
    if (changes.soundEffects) {
      soundEffects = changes.soundEffects.newValue !== false;
    }
  });

  chrome.storage.local.get(["flashNewTickets", "soundEffects"]).then((settings) => {
    flashNewTickets = settings.flashNewTickets !== false;
    soundEffects = settings.soundEffects !== false;
    alertSettingsLoaded = true;
    if (ticketTable) scanTickets(ticketTable, processedRows);
  });

  window.__triageSniper = { sync };
  sync();
})();
