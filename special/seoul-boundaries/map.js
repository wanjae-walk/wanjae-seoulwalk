'use strict';

const statusText = document.querySelector('#status');
let boundaryMessage = statusText.textContent;
let locationMessage = '';
function setBoundaryStatus(message) {
    boundaryMessage = message;
    if (!locationMessage) statusText.textContent = message;
}
function setLocationStatus(message) {
    locationMessage = message;
    statusText.textContent = message || boundaryMessage;
}
const buttons = Array.from(document.querySelectorAll('[data-layer]'));
const options = {
    district: { name: '자치구', color: '#704696', labelZoom: 9, weight: 2 },
    admin: { name: '행정동', color: '#2d69b4', labelZoom: 13, weight: 1.7 },
    legal: { name: '법정동', color: '#378755', labelZoom: 14, weight: 1.5 }
};

if (typeof L === 'undefined') {
    statusText.textContent = '지도 구성 요소를 불러오지 못했습니다. 인터넷 연결을 확인하고 새로고침해 주세요.';
} else {
    initializeMap();
}

function initializeMap() {
    const seoulBounds = [[37.413, 126.764], [37.713, 127.185]];
    const map = L.map('map').fitBounds(seoulBounds, { padding: [12, 12] });
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
        maxZoom: 19,
        opacity: 0.8,
        attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
    }).addTo(map);

    addLocationControl(map);

    const labels = L.layerGroup().addTo(map);
    const datasets = new Map();
    let activeLayer;
    let request = 0;

    async function loadLayer(key) {
        if (!datasets.has(key)) {
            const response = await fetch('data/' + key + '.geojson');
            if (!response.ok) throw new Error('Boundary data request failed');
            datasets.set(key, await response.json());
        }
        return datasets.get(key);
    }

    function drawLabels(data, settings) {
        labels.clearLayers();
        if (map.getZoom() < settings.labelZoom) return;

        const size = map.getSize();
        const occupied = [];
        for (const { properties } of data.features) {
            const { name, anchor } = properties;
            const point = map.latLngToContainerPoint(anchor);
            const width = Math.max(30, name.length * 14 + 8);
            const left = point.x - width / 2;
            const top = point.y - 9;
            const right = left + width;
            const bottom = top + 18;
            if (left < 0 || top < 0 || right > size.x || bottom > size.y) continue;
            if (occupied.some(box => left < box.right && right > box.left && top < box.bottom && bottom > box.top)) continue;

            occupied.push({ left, top, right, bottom });
            const text = document.createElement('span');
            text.textContent = name;
            text.style.color = settings.color;
            const icon = L.divIcon({ className: 'boundary-label', html: text, iconSize: [width, 18] });
            labels.addLayer(L.marker(anchor, { icon, interactive: false, keyboard: false }));
        }
    }

    let updateLabels = () => {};
    map.on('moveend', () => updateLabels());

    async function showLayer(key) {
        const token = ++request;
        const settings = options[key];
        setBoundaryStatus(settings.name + ' 경계를 불러오는 중입니다.');
        try {
            const data = await loadLayer(key);
            if (token !== request) return;
            const layer = L.geoJSON(data, {
                style: { color: settings.color, weight: settings.weight, fillOpacity: 0.035 },
                onEachFeature(feature, boundary) {
                    const popup = document.createElement('strong');
                    popup.textContent = feature.properties.name;
                    boundary.bindPopup(popup);
                }
            });
            if (activeLayer) map.removeLayer(activeLayer);
            activeLayer = layer.addTo(map);
            buttons.forEach(button => button.setAttribute('aria-pressed', String(button.dataset.layer === key)));
            updateLabels = () => {
                drawLabels(data, settings);
                setBoundaryStatus(map.getZoom() < settings.labelZoom
                    ? '확대하면 ' + settings.name + ' 이름이 표시됩니다. 경계를 누르면 이름을 확인할 수 있습니다.'
                    : '경계 안을 누르면 ' + settings.name + ' 이름을 확인할 수 있습니다.');
            };
            updateLabels();
        } catch {
            if (token === request) {
                setBoundaryStatus(settings.name + ' 경계를 불러오지 못했습니다. 같은 버튼을 눌러 다시 시도해 주세요.');
            }
        }
    }

    buttons.forEach(button => button.addEventListener('click', () => showLayer(button.dataset.layer)));
    showLayer('district');
}


function addLocationControl(map) {
    const control = L.control({ position: 'bottomright' });
    let positionMarker;
    let accuracyCircle;
    let watchId = null;
    let generation = 0;

    control.onAdd = () => {
        const container = L.DomUtil.create('div');
        const button = document.createElement('button');
        button.type = 'button';
        button.textContent = '내 위치';
        button.setAttribute('aria-pressed', 'false');
        button.className = 'location-button';
        const hint = document.createElement('div');
        hint.id = 'location-hint';
        hint.className = 'location-hint';
        const emphasis = document.createElement('strong');
        emphasis.textContent = '현재 위치를 확인한 후';
        hint.append('아래 버튼을 눌러', document.createElement('br'), emphasis,
            document.createElement('br'), '이용하세요.');
        const feedback = document.createElement('div');
        feedback.className = 'gps-location-feedback';
        feedback.hidden = true;
        feedback.setAttribute('aria-hidden', 'true'); // header already announces status
        container.style.position = 'relative';
        container.append(hint, feedback, button);
        button.setAttribute('aria-describedby', hint.id);

        function dismissHint() {
            hint.hidden = true;
            button.removeAttribute('aria-describedby');
        }

        const hintTimer = window.setTimeout(dismissHint, 7000);
        button.addEventListener('click', () => {
            window.clearTimeout(hintTimer);
            dismissHint();
        }, { once: true });
        L.DomEvent.disableClickPropagation(container);
        L.DomEvent.disableScrollPropagation(container);

        const help = document.getElementById('gpsHelp');
        const helpReason = document.getElementById('gpsHelpReason');
        const helpUrl = document.getElementById('gpsHelpUrl');
        const copyResult = document.getElementById('gpsCopyResult');
        const helpChrome = document.getElementById('gpsHelpChrome');
        let pendingTimer = null;
        let helpTimer = null;
        let tracking = false;
        let failureMessage = '';
        let feedbackTimer = null;
        let progressStartedAt = null;
        const searchingMessage = 'GPS 현재 위치를 확인하는 중…';
        const minimumSearchingMs = 1000;

        function showFeedback(message) {
            setLocationStatus(message);
            feedback.textContent = message;
            feedback.hidden = !message;
        }
        function clearFeedbackTimer() {
            window.clearTimeout(feedbackTimer);
            feedbackTimer = null;
        }

        function clearPendingTimer() {
            window.clearTimeout(pendingTimer);
            pendingTimer = null;
        }
        function clearHelpTimer() {
            window.clearTimeout(helpTimer);
            helpTimer = null;
        }
        function closeHelp() {
            clearHelpTimer();
            help.hidden = true;
            clearFeedbackTimer();
            showFeedback('');
            button.focus();
        }
        function openHelp() {
            clearHelpTimer();
            clearFeedbackTimer();
            setLocationStatus(failureMessage);
            feedback.hidden = true;
            helpReason.textContent = failureMessage;
            copyResult.textContent = '';
            helpUrl.hidden = true;
            help.hidden = false;
            helpChrome.focus();
        }
        document.getElementById('gpsHelpClose').addEventListener('click', closeHelp);
        help.addEventListener('keydown', event => {
            if (event.key === 'Escape') closeHelp();
        });
        function stopTracking() {
            generation++;
            tracking = false;
            clearPendingTimer();
            clearHelpTimer();
            clearFeedbackTimer();
            progressStartedAt = null;
            if (watchId !== null) {
                try { navigator.geolocation.clearWatch(watchId); } catch (e) {}
                watchId = null;
            }
            if (positionMarker) {
                positionMarker.remove();
                accuracyCircle.remove();
                positionMarker = undefined;
                accuracyCircle = undefined;
            }
            button.textContent = '내 위치';
            button.setAttribute('aria-pressed', 'false');
            showFeedback('');
        }
        function fail(message) {
            const remaining = progressStartedAt === null ? 0
                : Math.max(0, minimumSearchingMs - (Date.now() - progressStartedAt));
            stopTracking();
            failureMessage = message;
            // Keep the initial progress visible even if the native browser rejects GPS immediately.
            if (remaining > 0) {
                showFeedback(searchingMessage);
                feedbackTimer = window.setTimeout(() => {
                    feedbackTimer = null;
                    showFeedback(message);
                }, remaining);
            } else {
                showFeedback(message);
            }
            helpTimer = window.setTimeout(openHelp, 3000);
        }

        window.addEventListener('pagehide', () => {
            stopTracking();
            help.hidden = true;
        });
        button.addEventListener('click', () => {
            if (helpTimer !== null) {
                // A repeated tap during the error notice opens help, rather than restarting the timer.
                openHelp();
                return;
            }
            if (tracking) {
                stopTracking();
                return;
            }
            progressStartedAt = Date.now();
            showFeedback(searchingMessage);
            if (!navigator.geolocation) {
                fail('이 브라우저에서는 현재 위치를 확인할 수 없습니다.');
                return;
            }

            const current = ++generation;
            tracking = true;
            button.textContent = '위치 확인 중… · 취소';
            button.setAttribute('aria-pressed', 'true');
            // Some embedded browsers never call either GPS callback.
            pendingTimer = window.setTimeout(() => {
                if (current === generation && !positionMarker) {
                    fail('현재 위치를 확인하지 못했습니다. 휴대폰 위치 설정을 확인해 주세요.');
                }
            }, 18000);
            try {
                const id = navigator.geolocation.watchPosition(({ coords }) => {
                    if (current !== generation) return;
                    clearPendingTimer();
                    const position = [coords.latitude, coords.longitude];
                    const firstPosition = !positionMarker;
                    if (firstPosition) {
                        accuracyCircle = L.circle(position, {
                            radius: coords.accuracy, color: '#2165b8',
                            weight: 1, fillOpacity: 0.1, interactive: false
                        }).addTo(map);
                        positionMarker = L.circleMarker(position, {
                            radius: 7, color: '#fff', weight: 2,
                            fillColor: '#236bce', fillOpacity: 1, interactive: false
                        }).addTo(map);
                    } else {
                        accuracyCircle.setLatLng(position).setRadius(coords.accuracy);
                        positionMarker.setLatLng(position);
                    }

                    accuracyCircle.bringToFront();
                    positionMarker.bringToFront();
                    if (firstPosition) map.setView(position, Math.max(map.getZoom(), 16));
                    button.textContent = '위치 추적 끄기';
                    progressStartedAt = null;
                    showFeedback('');
                }, error => {
                    if (current !== generation) return;
                    if (error.code === 1) {
                        fail('브라우저에서 위치 권한을 허용해 주세요.');
                        return;
                    }
                    if (!positionMarker) {
                        fail(error.code === 3
                            ? '현재 위치 확인 시간이 초과되었습니다.'
                            : 'GPS 위치를 확인하지 못했습니다.');
                        return;
                    }
                    button.textContent = '위치 신호 대기 중 · 취소';
                    showFeedback('위치 신호를 기다리는 중입니다. 잠시 기다리거나 휴대폰 위치 설정을 확인해 주세요.');
                }, { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 });
                if (current === generation) watchId = id;
                else navigator.geolocation.clearWatch(id);
            } catch (e) {
                if (current === generation) fail('이 브라우저에서 위치 기능을 실행하지 못했습니다.');
            }
        });
        return container;
    };
    control.addTo(map);
}
