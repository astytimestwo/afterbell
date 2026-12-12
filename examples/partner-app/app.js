// Partner example: one report in, one routing answer out.
// With an API key it calls POST /api/v1/signals (stored, opens an incident).
// Without a key it calls POST /api/v1/signals/preview (a dry run that stores nothing).

(function () {
  "use strict";

  var el = function (id) {
    return document.getElementById(id);
  };
  var base = el("base");
  var key = el("key");
  var statusLine = el("status");

  // When the page is served by the hub itself, the hub address is this page's origin.
  if (location.protocol.indexOf("http") === 0) {
    base.value = location.origin;
  }

  function hubUrl(path) {
    return base.value.replace(/\/+$/, "") + path;
  }

  function showCalls() {
    var lat = el("lat").value;
    var lon = el("lon").value;
    el("calls").textContent =
      "POST " + hubUrl("/api/v1/signals") + "\n" +
      "X-API-Key: <your key>\n" +
      'Content-Type: application/json\n\n' +
      JSON.stringify({ text: "…", hazard_hint: "snakebite", lat: Number(lat), lon: Number(lon), count: 1 }, null, 2) +
      "\n\nGET " + hubUrl("/api/v1/readiness/nearest?item=anti_venom&lat=" + lat + "&lon=" + lon);
  }

  function setPlace(lat, lon) {
    el("lat").value = Number(lat).toFixed(4);
    el("lon").value = Number(lon).toFixed(4);
    showCalls();
  }

  Array.prototype.forEach.call(document.querySelectorAll("button[data-lat]"), function (button) {
    button.addEventListener("click", function () {
      setPlace(button.getAttribute("data-lat"), button.getAttribute("data-lon"));
    });
  });

  el("locate").addEventListener("click", function () {
    if (!navigator.geolocation) {
      statusLine.textContent = "This browser cannot share a location. Type the coordinates instead.";
      return;
    }
    statusLine.textContent = "Asking for your location…";
    navigator.geolocation.getCurrentPosition(
      function (position) {
        setPlace(position.coords.latitude, position.coords.longitude);
        statusLine.textContent = "";
      },
      function () {
        statusLine.textContent = "Location was not shared. Type the coordinates or pick a preset.";
      },
      { timeout: 8000 }
    );
  });

  ["base", "lat", "lon"].forEach(function (id) {
    el(id).addEventListener("input", showCalls);
  });

  function line(text) {
    var item = document.createElement("li");
    item.textContent = text;
    return item;
  }

  function render(result) {
    var routing = result.routing;
    el("answer").hidden = false;
    el("summary").textContent = routing ? routing.summary : "The hub returned no routing advice for this report.";
    var list = el("facilities");
    list.textContent = "";
    ((routing && routing.facilities) || []).forEach(function (f) {
      var item = line(f.facility + ", " + f.district + (f.distance_km !== null ? " (" + Math.round(f.distance_km) + " km)" : ""));
      var detail = document.createElement("span");
      var also = Object.keys(f.also || {}).map(function (name) {
        return name.replace(/_/g, " ") + ": " + f.also[name];
      });
      detail.textContent = f.item_label + ": " + f.units + (also.length ? "; " + also.join("; ") : "") + " (simulated)";
      item.appendChild(detail);
      list.appendChild(item);
    });
    el("incident").textContent = result.stored
      ? "Stored as signal " + result.signal_id + (result.incident_id ? ". Incident " + result.incident_id + " is open in the hub." : ".")
      : "Dry run: nothing was stored. Add an API key to open an incident in the hub.";
  }

  el("report").addEventListener("submit", function (event) {
    event.preventDefault();
    if (!base.value) {
      statusLine.textContent = "Enter the hub address first.";
      return;
    }
    var body = {
      text: el("text").value,
      hazard_hint: "snakebite",
      lat: Number(el("lat").value),
      lon: Number(el("lon").value),
      count: 1,
    };
    var headers = { "Content-Type": "application/json" };
    var path = "/api/v1/signals/preview";
    if (key.value) {
      headers["X-API-Key"] = key.value;
      path = "/api/v1/signals";
    }
    el("send").disabled = true;
    statusLine.textContent = "Sending…";
    fetch(hubUrl(path), { method: "POST", headers: headers, body: JSON.stringify(body) })
      .then(function (response) {
        return response.json().then(function (data) {
          if (!response.ok) {
            throw new Error(data && data.detail ? data.detail : "The hub answered " + response.status + ".");
          }
          return data;
        });
      })
      .then(function (result) {
        statusLine.textContent = "";
        render(result);
      })
      .catch(function (error) {
        statusLine.textContent = error.message || "Could not reach the hub.";
      })
      .finally(function () {
        el("send").disabled = false;
      });
  });

  showCalls();
})();
