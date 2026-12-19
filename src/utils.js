function getFaviconUrl(feedUrl) {
  try {
    if (feedUrl && (feedUrl.startsWith('imap:') || feedUrl.startsWith('email_'))) {
      const lower = feedUrl.toLowerCase();
      if (lower.includes('gmail') || lower.includes('google')) {
        return 'https://www.google.com/s2/favicons?domain=gmail.com&sz=16';
      }
      if (lower.includes('outlook') || lower.includes('office') || lower.includes('hotmail')) {
        return 'https://www.google.com/s2/favicons?domain=outlook.com&sz=16';
      }
      if (lower.includes('yahoo')) {
        return 'https://www.google.com/s2/favicons?domain=yahoo.com&sz=16';
      }
      if (lower.includes('gmx')) {
        return 'https://www.google.com/s2/favicons?domain=gmx.net&sz=16';
      }
      if (lower.includes('web.de')) {
        return 'https://www.google.com/s2/favicons?domain=web.de&sz=16';
      }
      if (lower.includes('t-online')) {
        return 'https://www.google.com/s2/favicons?domain=t-online.de&sz=16';
      }
      if (lower.includes('icloud') || lower.includes('apple') || lower.includes('me.com')) {
        return 'https://www.google.com/s2/favicons?domain=icloud.com&sz=16';
      }
      return '128.png';
    }
    const url = new URL(feedUrl);
    const domain = url.hostname;
    return `https://www.google.com/s2/favicons?domain=${domain}&sz=16`;
  } catch (error) {
    console.error("Invalid URL for favicon:", feedUrl, error);
    return "128.png"; // Fallback
  }
}

/**
 * Creates the HTML element for a single post.
 * (CHANGED: New HTML structure with .main-content and .post-meta)
 */
function createPostElement(post, isRead, isFavorited, isKeywordMatch) {
  // The main element is now a DIV, not an A-tag
  const item = document.createElement('div');
  item.className = 'post-item';
  item.postData = post; // Attach post data for search logic

  if (isRead) {    item.classList.add('read');
  }
  if (isKeywordMatch) {
    item.classList.add('keyword-match');
  }

  // Thumbnail (if available)
  if (post.featuredImage && post.featuredImage.length > 0) {
    console.log(`[Extension Rendering] Creating thumbnail for "${post.title}": ${post.featuredImage}`);
    const img = document.createElement('img');
    img.src = post.featuredImage;
    img.className = 'post-thumbnail';
    img.onerror = function() {
      console.warn(`[Extension Rendering] Image failed to load: ${this.src}`);
      if (!this.dataset.retried && this.src && !this.src.startsWith('data:')) {
        this.dataset.retried = 'true';
        try {
          const url = new URL(this.src);
          url.searchParams.set('cb', Date.now());
          this.src = url.toString();
        } catch (e) {
          this.style.display = 'none';
        }
      } else {
        this.style.display = 'none';
      }
    };
    item.appendChild(img);
  } else if (post.isGmail || (post.link && post.link.includes('mail.google.com'))) {
    console.log(`[Extension Rendering] Creating Gmail icon for "${post.title}"`);
    const img = document.createElement('img');
    img.src = 'gmail.png';
    img.className = 'post-thumbnail';
    item.appendChild(img);
  } else {
    console.log(`[Extension Rendering] No thumbnail available for "${post.title}"`);
  }

  // NEW: Wrapper for text and actions
  const mainContent = document.createElement('div');
  mainContent.className = 'main-content';

  // Title is now the link
  const title = document.createElement('a'); 
  title.href = post.link;
  title.target = '_blank';
  title.className = 'post-title';
  const decodedTitle = decodeHTML(post.title);
  title.textContent = decodedTitle;
  title.title = decodedTitle; 
  mainContent.appendChild(title); // Title to mainContent
  
  // NEW: .post-meta wrapper for date and actions
  const metaWrapper = document.createElement('div');
  metaWrapper.className = 'post-meta';

  const date = document.createElement('p');
  date.className = 'post-date';
  date.textContent = timeAgo(post.date); 
  metaWrapper.appendChild(date); // Date to metaWrapper

  // Add video length if available
  if (post.videoLength) {
    const durationSpan = document.createElement('span');
    durationSpan.className = 'post-duration';
    durationSpan.textContent = ` (${formatDuration(post.videoLength)})`;
    metaWrapper.appendChild(durationSpan);
  } else if (post.readingTime) { // Display reading time if not a video
    const readingTimeSpan = document.createElement('span');
    readingTimeSpan.className = 'post-duration'; // Reuse class
    readingTimeSpan.textContent = ` (${post.readingTime} min read)`;
    metaWrapper.appendChild(readingTimeSpan);
  }
  
  // Wrapper for ALL actions
  const actionsWrapper = document.createElement('div');
  actionsWrapper.className = 'post-actions';

  // Read mode button
  const readBtn = document.createElement('a');
  readBtn.href = '#';
  readBtn.className = 'read-mode-btn';
  readBtn.title = window.i18n ? window.i18n.t('post_action_read_mode') : 'Open in Reader Mode';
  readBtn.setAttribute('data-i18n-title', 'post_action_read_mode');
  readBtn.innerHTML = '&#128083;'; // Glasses emoji
  actionsWrapper.appendChild(readBtn);

  // Favorite button
  const starBtn = document.createElement('a');
  starBtn.href = '#';
  starBtn.className = 'favorite-btn';
  starBtn.title = window.i18n ? window.i18n.t('tooltip_add_favorites') : 'Add to favorites';
  starBtn.setAttribute('data-i18n-title', 'tooltip_add_favorites');
  starBtn.innerHTML = '&#9734;'; 
  if (isFavorited) {
    starBtn.classList.add('favorited');
    starBtn.innerHTML = '&#9733;'; 
    starBtn.title = window.i18n ? window.i18n.t('tooltip_remove_favorites') : 'Remove from favorites';
    starBtn.setAttribute('data-i18n-title', 'tooltip_remove_favorites');
  }
  actionsWrapper.appendChild(starBtn);

  // NEW: Summary/Clipboard button (📋)
  const summaryBtn = document.createElement('a');
  summaryBtn.href = '#';
  summaryBtn.className = 'summary-btn';
  summaryBtn.title = window.i18n ? window.i18n.t('tooltip_add_summary') : 'Add to summary cart';
  summaryBtn.setAttribute('data-i18n-title', 'tooltip_add_summary');
  summaryBtn.innerHTML = '&#128203;'; // Clipboard emoji
  
  // The 'active' class and styling will be handled by the caller (popup.js or feedpage.js)
  actionsWrapper.appendChild(summaryBtn);

  // "Mark as unread" button
  const unreadBtn = document.createElement('a');
  unreadBtn.href = '#';
  unreadBtn.className = 'mark-unread-btn';
  unreadBtn.title = window.i18n ? window.i18n.t('post_action_mark_unread') : 'Mark as unread';
  unreadBtn.setAttribute('data-i18n-title', 'post_action_mark_unread');
  unreadBtn.textContent = window.i18n ? window.i18n.t('post_action_mark_unread') : 'Mark as Unread';
  actionsWrapper.appendChild(unreadBtn);
  
  metaWrapper.appendChild(actionsWrapper); // Actions to metaWrapper
  mainContent.appendChild(metaWrapper); // metaWrapper to mainContent
  
  item.appendChild(mainContent); // mainContent to post-item
  
  return item;
}

/**
 * Converts an ISO date to a "time ago" string.
 */
function timeAgo(isoDate) {
  const date = new Date(isoDate);

  if (isNaN(date.getTime())) {
    return "Unknown date";
  }

  const seconds = Math.floor((new Date() - date) / 1000);
  
  let interval = seconds / 31536000;
  if (interval > 1) return Math.floor(interval) + " years ago";
  interval = seconds / 2592000;
  if (interval > 1) return Math.floor(interval) + " months ago";
  interval = seconds / 86400;
  if (interval > 1) return Math.floor(interval) + " days ago";
  interval = seconds / 3600;
  if (interval > 1) return Math.floor(interval) + " hours ago";
  interval = seconds / 60;
  if (interval > 1) return Math.floor(interval) + " minutes ago";
  return "just now";
}

/**
 * Formats feed fetch countdown or current status into a human-readable string.
 * @param {Object} info - { nextFetchTimestamp, isFetching, isAutoFetchOff, isSleeping, sleepingUntil }
 * @param {string} lang - 'en' | 'de' | 'es' | 'fr'
 * @returns {string}
 */
function formatCountdownStatus(info, lang = 'en') {
  if (!info) return '';
  const l = (lang || 'en').toLowerCase().substring(0, 2);

  if (info.isFetching) {
    if (l === 'de') return "Feeds werden abgerufen...";
    if (l === 'es') return "Actualizando feeds...";
    if (l === 'fr') return "Vérification des flux...";
    return "Checking feeds...";
  }

  if (info.isAutoFetchOff) {
    if (l === 'de') return "Autom. Abruf: Aus";
    if (l === 'es') return "Actualización autom.: Desactivada";
    if (l === 'fr') return "Récupération auto : Désactivée";
    return "Auto-fetch: OFF";
  }

  if (info.isSleeping) {
    const time = info.sleepingUntil || '';
    if (l === 'de') return time ? `Ruht bis ${time}` : "Ruht außerhalb Zeitplan";
    if (l === 'es') return time ? `Pausa hasta ${time}` : "Pausa fuera de horario";
    if (l === 'fr') return time ? `En pause jusqu'à ${time}` : "En pause";
    return time ? `Sleeping until ${time}` : "Sleeping (off schedule)";
  }

  const targetTs = Number(info.nextFetchTimestamp);
  if (!targetTs || isNaN(targetTs) || targetTs <= 0) {
    if (l === 'de') return "Autom. Abruf: Aus";
    if (l === 'es') return "Actualización autom.: Desactivada";
    if (l === 'fr') return "Récupération auto : Désactivée";
    return "Auto-fetch: OFF";
  }

  const remainingSeconds = Math.round((targetTs - Date.now()) / 1000);

  if (remainingSeconds <= 1) {
    if (l === 'de') return "Nächster Abruf: Gleich...";
    if (l === 'es') return "Próxima actualización: Pronto...";
    if (l === 'fr') return "Prochaine vérification : Bientôt...";
    return "Next check: Soon...";
  }

  if (remainingSeconds < 60) {
    if (l === 'de') return `Nächster Abruf: in ${remainingSeconds}s`;
    if (l === 'es') return `Próxima actualización: en ${remainingSeconds}s`;
    if (l === 'fr') return `Prochaine vérification : dans ${remainingSeconds}s`;
    return `Next check: in ${remainingSeconds}s`;
  }

  const remainingMinutes = Math.round(remainingSeconds / 60);
  if (l === 'de') return `Nächster Abruf: in ca. ${remainingMinutes} Min.`;
  if (l === 'es') return `Próxima actualización: en aprox. ${remainingMinutes} min`;
  if (l === 'fr') return `Prochaine vérification : dans env. ${remainingMinutes} min`;
  return `Next check: in approx. ${remainingMinutes} min`;
}

/**
 * Parses multi-language relative date strings (EN, DE, ES, FR) into ISO timestamps.
 */
function parseRelativeDate(text) {
  if (!text || typeof text !== 'string') return null;
  const clean = text.trim().toLowerCase();

  let val = null;
  const numMatch = clean.match(/(\d+)/);
  if (numMatch) {
    val = parseInt(numMatch[1], 10);
  } else if (clean.includes('gestern') || clean.includes('yesterday') || clean.includes('hier') || clean.includes('ayer')) {
    val = 1;
    const d = new Date();
    d.setDate(d.getDate() - 1);
    return d.toISOString();
  } else if (/\b(ein|eine|einer|einem|one|un|une)\b/.test(clean)) {
    val = 1;
  }

  if (val === null || isNaN(val) || val <= 0) return null;

  const d = new Date();

  // Seconds: sek, sec
  if (/sek|sec/.test(clean)) {
    d.setSeconds(d.getSeconds() - val);
    return d.toISOString();
  }

  // Minutes: min
  if (/min/.test(clean)) {
    d.setMinutes(d.getMinutes() - val);
    return d.toISOString();
  }

  // Hours: std, stund, hour, hr, heur, hora, h
  if (/std|stund|hour|hr|heur|hora|\b\d+\s*h\b/.test(clean)) {
    d.setHours(d.getHours() - val);
    return d.toISOString();
  }

  // Days: tag, day, jour, día, dia, d, j
  if (/tag|day|\b\d+\s*d\b|jour|d[íi]a|\b\d+\s*j\b/.test(clean)) {
    d.setDate(d.getDate() - val);
    return d.toISOString();
  }

  // Weeks: woch, week, wk, semain, semana, w
  if (/woch|week|wk|semain|semana|\b\d+\s*w\b/.test(clean)) {
    d.setDate(d.getDate() - (val * 7));
    return d.toISOString();
  }

  // Months: monat, month, mo, mois, mes
  if (/monat|month|\b\d+\s*mo\b|mois|mes/.test(clean)) {
    d.setMonth(d.getMonth() - val);
    return d.toISOString();
  }

  // Years: jahr, year, yr, an, ans, année, año, y
  if (/jahr|year|yr|ann|a[ñn]o|\b\d+\s*an\b|\b\d+\s*ans\b|\b\d+\s*y\b/.test(clean)) {
    d.setFullYear(d.getFullYear() - val);
    return d.toISOString();
  }

  return null;
}
window.parseRelativeDate = parseRelativeDate;

/**
 * Decodes HTML entities in a string.
 * @param {string} str The string to decode.
 * @returns {string} The decoded string.
 */
function decodeHTML(str) {
  if (!str) return '';
  const txt = document.createElement('textarea');
  txt.innerHTML = str;
  return txt.value;
}

/**
 * Escapes HTML special characters to prevent XSS.
 * @param {string} str The string to escape.
 * @returns {string} The escaped string.
 */
function escapeHTML(str) {
  if (typeof str !== 'string') return '';
  return str.replace(/[&<>"']/g, function(match) {
    return {
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      '"': '&quot;',
      "'": '&#39;'
    }[match];
  });
}

/**
 * Formats a duration in seconds into HH:MM:SS.
 * @param {number} seconds - The duration in seconds.
 * @returns {string} The formatted duration.
 */
function formatDuration(seconds) {
  if (isNaN(seconds) || seconds < 0) return '';
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const remainingSeconds = Math.floor(seconds % 60);

  const parts = [];
  if (hours > 0) parts.push(hours.toString().padStart(2, '0'));
  parts.push(minutes.toString().padStart(2, '0'));
  parts.push(remainingSeconds.toString().padStart(2, '0'));

  return parts.join(':');
}

/**
 * Parses an ISO 8601 duration string (e.g., "PT1M35S") into seconds.
 * @param {string} duration - The ISO 8601 duration string.
 * @returns {number|null} The total duration in seconds, or null if parsing fails.
 */
function parseISO8601Duration(duration) {
  if (!duration || typeof duration !== 'string') {
    return null;
  }
  
  const match = duration.match(/PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?/);

  if (!match) {
    return null;
  }

  const hours = parseInt(match[1] || 0, 10);
  const minutes = parseInt(match[2] || 0, 10);
  const seconds = parseInt(match[3] || 0, 10);

  return (hours * 3600) + (minutes * 60) + seconds;
}

/**
 * Calculates the estimated reading time for a given text.
 * @param {string} text - The text to calculate the reading time for.
 * @returns {number} - The estimated reading time in minutes.
 */
function calculateReadingTime(text) {
  if (!text) return 0;
  // Strip HTML tags to get a better word count
  const plainText = text.replace(/<[^>]+>/g, ' ');
  const wordsPerMinute = 225; // Average reading speed
  const words = plainText.trim().split(/\s+/).length;
  const time = Math.ceil(words / wordsPerMinute);
  return time;
}

/**
 * Extracts the YouTube channel ID from a feed URL or channel page URL.
 * @param {string} url The YouTube URL.
 * @returns {Promise<string|null>} The channel ID or null if not found.
 */
async function getYouTubeChannelIdFromUrl(url) {
  try {
    const urlObj = new URL(url);
    if (!urlObj.hostname.includes('youtube.com')) return null;

    // 1. Already a feed URL?
    if (urlObj.pathname === '/feeds/videos.xml') {
      return urlObj.searchParams.get('channel_id');
    }

    // 2. Is it a direct channel ID URL? /channel/UC...
    const channelMatch = urlObj.pathname.match(/\/channel\/(UC[a-zA-Z0-9_-]+)/);
    if (channelMatch) return channelMatch[1];

    // 3. Otherwise, fetch the page to find the channel ID (via RSS link or metadata)
    const response = await fetch(url);
    if (!response.ok) return null;
    const html = await response.text();

    // Look for the RSS feed link
    const rssMatch = html.match(/youtube\.com\/feeds\/videos\.xml\?channel_id=(UC[a-zA-Z0-9_-]+)/);
    if (rssMatch) return rssMatch[1];
       
    // Look for externalId or channelId in JSON/scripts
    const idMatch = html.match(/"externalId":"(UC[a-zA-Z0-9_-]+)"/) || html.match(/"channelId":"(UC[a-zA-Z0-9_-]+)"/);
    if (idMatch) return idMatch[1];

  } catch (error) {
    console.error('Error resolving YouTube channel ID:', error);
  }
  return null;
}

/**
 * Fetches the channel name for a given YouTube channel ID.
 * @param {string} channelId The YouTube channel ID.
 * @returns {Promise<string>} The channel name.
 */
async function getYouTubeChannelName(channelId) {
  const channelUrl = `https://www.youtube.com/channel/${channelId}`;
  try {
    const response = await fetch(channelUrl);
    if (!response.ok) {
      throw new Error(`Failed to fetch channel page: ${response.statusText}`);
    }
    const html = await response.text();
    const titleMatch = html.match(/<title>(.*?)<\/title>/);
    if (titleMatch && titleMatch[1]) {
      // Clean up the title, e.g., "Channel Name - YouTube" -> "Channel Name"
      return titleMatch[1].replace(/ - YouTube$/, '').trim();
    }
    throw new Error('Could not find title tag in channel page.');
  } catch (error) {
    console.error(`Error fetching YouTube channel name for ${channelId}:`, error);
    // As a fallback, just return the channelId, so the user has something.
    return channelId;
  }
}

/**
 * Parses a HH:MM:SS or MM:SS timestamp string into total seconds.
 * @param {string} ts - The timestamp string (e.g. '1:23', '01:23:45').
 * @returns {number} Total seconds.
 */
function parseTimestampToSeconds(ts) {
    if (!ts || typeof ts !== 'string') return 0;
    const parts = ts.trim().split(':').map(Number);
    if (parts.length === 2) return (parts[0] || 0) * 60 + (parts[1] || 0);
    if (parts.length === 3) return (parts[0] || 0) * 3600 + (parts[1] || 0) * 60 + (parts[2] || 0);
    return 0;
}

/**
 * Safely converts plain text URLs into clickable HTML anchors.
 * @param {string} text - HTML-escaped string.
 * @returns {string} String with <a> tags.
 */
function linkifyUrls(text) {
    if (!text || typeof text !== 'string') return '';
    const urlRegex = /(https?:\/\/[^\s<]+[^<.,:;"')\]\s])/g;
    return text.replace(urlRegex, url => `<a href="${url}" target="_blank" rel="noopener noreferrer">${url}</a>`);
}

/**
 * Formats description text, cleanly separating YouTube-style timeline chapters
 * from normal text so subsequent description paragraphs are not swallowed.
 * @param {string} descriptionContent The raw description text.
 * @param {string} [videoId] Optional YouTube video ID for direct timestamp links.
 * @returns {string} The formatted HTML string.
 */
function formatDescription(descriptionContent, videoId = '') {
    if (!descriptionContent) return '';

    const rawText = String(descriptionContent).replace(/\r\n/g, '\n').replace(/\r/g, '\n');
    const lines = rawText.split('\n');

    const timestampRegex = /^\s*(\d{1,2}:\d{2}(?::\d{2})?)\s*(?:[-–—:]\s*)?(.*)$/;
    const headerRegex = /^\s*(?:chapters?|timestamps?|kapitel|timeline|inhaltsverzeichnis)\s*:?\s*$/i;

    let beforeLines = [];
    let timelineLines = [];
    let afterLines = [];
    let inTimeline = false;
    let timelineEnded = false;

    for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        const trimmed = line.trim();

        if (!inTimeline && !timelineEnded) {
            if (timestampRegex.test(trimmed)) {
                if (beforeLines.length > 0 && headerRegex.test(beforeLines[beforeLines.length - 1].trim())) {
                    const headerLine = beforeLines.pop();
                    timelineLines.push({ isHeader: true, text: headerLine.trim() });
                }
                inTimeline = true;
                timelineLines.push({ isTimestamp: true, line: trimmed });
            } else {
                beforeLines.push(line);
            }
        } else if (inTimeline) {
            if (timestampRegex.test(trimmed)) {
                timelineLines.push({ isTimestamp: true, line: trimmed });
            } else if (trimmed === '') {
                // Peek ahead: check if next non-empty line is still a timestamp
                let nextHasTimestamp = false;
                for (let j = i + 1; j < Math.min(i + 4, lines.length); j++) {
                    if (lines[j].trim() !== '') {
                        if (timestampRegex.test(lines[j].trim())) nextHasTimestamp = true;
                        break;
                    }
                }
                if (nextHasTimestamp) {
                    continue;
                } else {
                    inTimeline = false;
                    timelineEnded = true;
                }
            } else {
                inTimeline = false;
                timelineEnded = true;
                afterLines.push(line);
            }
        } else {
            afterLines.push(line);
        }
    }

    function formatTextSection(arr) {
        const text = arr.join('\n').trim();
        if (!text) return '';
        return text
            .split(/\n{2,}/)
            .map(para => {
                const escaped = escapeHTML(para.trim());
                const withLinks = linkifyUrls(escaped);
                return `<p>${withLinks.replace(/\n/g, '<br>')}</p>`;
            })
            .join('');
    }

    let result = '';

    const formattedBefore = formatTextSection(beforeLines);
    if (formattedBefore) result += formattedBefore;

    if (timelineLines.length > 0) {
        let timelineHtml = '<div class="timeline-block">';
        for (const item of timelineLines) {
            if (item.isHeader) {
                timelineHtml += `<div class="timeline-header"><strong>${escapeHTML(item.text)}</strong></div>`;
            } else if (item.isTimestamp) {
                const m = item.line.match(timestampRegex);
                if (m) {
                    const ts = m[1];
                    const label = m[2] ? linkifyUrls(escapeHTML(m[2])) : '';
                    const secs = parseTimestampToSeconds(ts);
                    const ytLink = videoId ? `https://www.youtube.com/watch?v=${videoId}&t=${secs}s` : '#';
                    timelineHtml += `<div class="timeline-item"><a href="${ytLink}" class="timeline-time" data-seconds="${secs}" target="_blank" rel="noopener noreferrer" title="Jump to ${ts}">${ts}</a><span class="timeline-text">${label}</span></div>`;
                }
            }
        }
        timelineHtml += '</div>';
        result += timelineHtml;
    }

    const formattedAfter = formatTextSection(afterLines);
    if (formattedAfter) result += formattedAfter;

    return result;
}

/**
 * Checks if a URL contains common hints for a feed (e.g., rss, atom, feed, .xml).
 * Uses a regex to ensure the hint is a distinct part of the URL (e.g., /feed/, .rss).
 * @param {string} url - The URL to check.
 * @returns {boolean} - True if hints are found, false otherwise.
 */
function hasFeedHints(url) {
  if (!url || typeof url !== 'string') return false;
  
  // Explicitly allow YouTube channel patterns
  const isYouTubeChannel = /youtube\.com\/(channel\/|user\/|c\/|@)/i.test(url);
  if (isYouTubeChannel) return true;

  // This regex looks for rss, atom, feed(s), or xml preceded and followed by
  // common URL separators or the start/end of the string.
  const regex = /(^|[\/\.\?\=\&\-\_])(rss|atom|feed|xml)s?([\/\.\?\=\&\-\_]|$)/i;
  return regex.test(url);
}

/**
 * Creates a responsive thumbnail placeholder for a YouTube video that links to the video.
 * @param {string} videoId The YouTube video ID.
 * @returns {HTMLElement} The container element with the thumbnail and play button.
 */
function createYouTubePlaceholder(videoId) {
    const container = document.createElement('div');
    container.className = 'video-container';
    // Inline styles as fallback if CSS is missing
    container.style.position = 'relative';
    container.style.paddingBottom = '56.25%';
    container.style.height = '0';
    container.style.overflow = 'hidden';
    container.style.maxWidth = '100%';
    container.style.margin = '20px 0';
    container.style.borderRadius = '8px';
    container.style.background = '#000';

    const linkEl = document.createElement('a');
    linkEl.href = `https://www.youtube.com/watch?v=${videoId}`;
    linkEl.target = '_blank';
    linkEl.rel = 'noopener noreferrer';
    linkEl.style.position = 'absolute';
    linkEl.style.top = '0';
    linkEl.style.left = '0';
    linkEl.style.width = '100%';
    linkEl.style.height = '100%';
    linkEl.style.display = 'flex';
    linkEl.style.alignItems = 'center';
    linkEl.style.justifyContent = 'center';
    linkEl.style.textDecoration = 'none';
    
    const img = document.createElement('img');
    img.src = `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`;
    img.alt = 'YouTube Video Thumbnail';
    img.onerror = function() {
      if (!this.dataset.retried && this.src && !this.src.startsWith('data:')) {
        this.dataset.retried = 'true';
        try {
          const url = new URL(this.src);
          url.searchParams.set('cb', Date.now());
          this.src = url.toString();
        } catch (e) {
          // ignore
        }
      }
    };
    img.style.position = 'absolute';
    img.style.top = '0';
    img.style.left = '0';
    img.style.width = '100%';
    img.style.height = '100%';
    img.style.objectFit = 'cover';
    img.style.border = '0';
    img.style.margin = '0';

    const playIcon = document.createElement('div');
    // A nice clean YouTube-style play button SVG
    playIcon.innerHTML = '<svg height="68" viewBox="0 0 68 48" width="68"><path d="M66.52,7.74c-0.78-2.93-2.49-5.41-5.42-6.19C55.79,.13,34,0,34,0S12.21,.13,6.9,1.55 C3.97,2.33,2.27,4.81,1.48,7.74C0.06,13.05,0,24,0,24s0.06,10.95,1.48,16.26c0.78,2.93,2.49,5.41,5.42,6.19 C12.21,47.87,34,48,34,48s21.79-0.13,27.1-1.55c2.93-0.78,4.64-3.26,5.42-6.19C67.94,34.95,68,24,68,24S67.94,13.05,66.52,7.74z" fill="#FF0000"></path><path d="M 45,24 27,14 27,34" fill="#fff"></path></svg>';
    playIcon.style.position = 'relative';
    playIcon.style.zIndex = '1';
    playIcon.style.filter = 'drop-shadow(0 2px 4px rgba(0,0,0,0.5))';
    playIcon.style.transition = 'transform 0.2s ease';
    
    linkEl.addEventListener('mouseenter', () => playIcon.style.transform = 'scale(1.1)');
    linkEl.addEventListener('mouseleave', () => playIcon.style.transform = 'scale(1)');

    linkEl.appendChild(img);
    linkEl.appendChild(playIcon);
    container.appendChild(linkEl);
    
    return container;
}

/**
 * Fetches a list of available Gemini models from the API, with caching.
 * @param {string} apiKey - The user's Gemini API key.
 * @returns {Promise<string[]>} - A promise that resolves to an array of model names.
 */
async function getAvailableGeminiModels(apiKey) {
    const cacheKey = 'gemini_models_cache';
    const cacheDuration = 24 * 60 * 60 * 1000; // 24 hours

    try {
        const cachedData = await new Promise(resolve => chrome.storage.local.get(cacheKey, resolve));
        if (cachedData[cacheKey]) {
            const { models, timestamp } = cachedData[cacheKey];
            if (Date.now() - timestamp < cacheDuration) {
                console.log('Using cached Gemini models.');
                return models;
            }
        }
    } catch (e) {
        console.error('Error reading model cache:', e);
    }

    console.log('Fetching fresh list of Gemini models.');
    try {
        const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models?key=${apiKey}`);
        if (!response.ok) {
            throw new Error(`API returned status ${response.status}`);
        }
        const data = await response.json();
        const supportedModels = data.models
            .filter(model =>
                model.supportedGenerationMethods.includes('generateContent') &&
                model.name.includes('gemini') // Only include gemini models
            )
            .map(model => model.name.replace('models/', ''));

        // Prioritize models: flash, then pro, then others
        supportedModels.sort((a, b) => {
            const aIsFlash = a.includes('flash');
            const bIsFlash = b.includes('flash');
            const aIsPro = a.includes('pro');
            const bIsPro = b.includes('pro');

            if (aIsFlash && !bIsFlash) return -1;
            if (!aIsFlash && bIsFlash) return 1;
            if (aIsPro && !bIsPro) return -1;
            if (!aIsPro && bIsPro) return 1;
            return b.localeCompare(a); // Reverse alphabetical for same type to prioritize newer versions
        });

        if (supportedModels.length > 0) {
            try {
                await new Promise(resolve => chrome.storage.local.set({
                    [cacheKey]: { models: supportedModels, timestamp: Date.now() }
                }, resolve));
            } catch (e) {
                console.error('Error saving model cache:', e);
            }
            return supportedModels;
        } else {
             // If the dynamic fetch fails or returns no models, use a safe default list.
            console.warn('Dynamic model fetch failed or returned no models. Using fallback list.');
            return ['gemini-1.5-flash-latest', 'gemini-pro-latest'];
        }

    } catch (error) {
        console.error('Failed to fetch available models, using fallback list:', error);
        // Fallback to a stable list if the API call fails
        return ['gemini-1.5-flash-latest', 'gemini-pro-latest'];
    }
}

// Utility to compress strings for URLs
function encodeForUrlSafe(str) {
    if (!str) return '';
    try {
        return btoa(unescape(encodeURIComponent(str)));
    } catch(e) {
        return '';
    }
}

function decodeFromUrlSafe(str) {
    if (!str) return '';
    try {
        return decodeURIComponent(escape(atob(str)));
    } catch(e) {
        return str; // fallback to raw string if not base64
    }
}

/**
 * Applies rules to a post and updates its state (matchedRules, isHidden, read status).
 * @param {object} post - The post object to process.
 * @param {array} rules - The list of active rules.
 * @param {Set} readLinksSet - The set of read links to update if needed.
 * @returns {object} The updated post.
 */
function localEscapeRegExp(string) {
    return string.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function localParseSearchQuery(query) {
    const searchInput = (query || '').trim();
    if (!searchInput) return [];

    const searchTerms = searchInput.split(',').map(t => t.trim()).filter(t => t.length > 0);

    const searchConditionGroups = searchTerms.map(term => {
        const conditions = [];
        let currentMustNot = false;
        const components = term.split(/(?:^|\s)(\+|\-)/);
        
        components.forEach(comp => {
            const trimmed = comp.trim();
            if (trimmed === '+') {
                currentMustNot = false;
            } else if (trimmed === '-') {
                currentMustNot = true;
            } else if (trimmed !== '') {
                const escapedTerm = localEscapeRegExp(trimmed).replace(/\\\*/g, '.*');
                conditions.push({
                    regex: new RegExp(escapedTerm, 'i'),
                    mustNot: currentMustNot
                });
            }
        });
        return conditions;
    }).filter(group => group.length > 0);

    return searchConditionGroups;
}

/**
 * Applies rules to a post and updates its state (matchedRules, isHidden, read status).
 * @param {object} post - The post object to process.
 * @param {array} rules - The list of active rules.
 * @param {Set} readLinksSet - The set of read links to update if needed.
 * @returns {object} The updated post.
 */
function applyRulesToPost(post, rules, readLinksSet) {
    if (!post) return post;
    
    // Ensure basic properties exist
    if (!post.matchedRules) post.matchedRules = [];
    post.isHidden = false;

    const enabledRules = rules.filter(rule => rule.enabled !== false);
    
    enabledRules.forEach(rule => {
        const rawFieldValue = rule.field === 'desc'
            ? (post.description || post.snippet || post.fullContentText || post.content || post.desc || '')
            : (post[rule.field] || '');
        const postValue = String(rawFieldValue);
        const ruleValue = (rule.value || '').trim();
        if (!ruleValue) return;

        let match = false;
        let matchedKeyword = '';

        if (rule.condition === 'equals') {
            match = postValue.toLowerCase() === ruleValue.toLowerCase();
            if (match) matchedKeyword = ruleValue;
        } else {
            const searchConditionGroups = localParseSearchQuery(ruleValue);
            if (searchConditionGroups.length > 0) {
                const matchingGroup = searchConditionGroups.find(group => 
                    group.every(cond => cond.mustNot ? !cond.regex.test(postValue) : cond.regex.test(postValue))
                );
                
                const matchesSearch = !!matchingGroup;
                
                if (rule.condition === 'contains') {
                    match = matchesSearch;
                    if (match && matchingGroup) {
                        const positiveCond = matchingGroup.find(c => !c.mustNot);
                        matchedKeyword = positiveCond ? positiveCond.regex.source.replace(/\\\*/g, '*').replace(/\\/g, '') : ruleValue;
                    }
                } else if (rule.condition === 'not-contains') {
                    match = !matchesSearch;
                }
            }
        }

        if (match) {
          // Track the match for the "Keyword Matches" view
          if (!post.matchedRules.some(m => m.id === rule.id)) {
              post.matchedRules.push({ id: rule.id, value: matchedKeyword || rule.value });
          }
          
          switch (rule.action) {
            case 'markAsRead': 
                if (readLinksSet) readLinksSet.add(post.link); 
                break;
            case 'hide': 
                post.isHidden = true; 
                break;
            // 'notify' is handled by the generic push to matchedRules above
          }
        }
    });
    
    return post;
}

/**
 * Validates that a URL uses an allowed safe scheme (http, https, mailto, relative, or safe raster data URI for images).
 */
function sanitizeSafeUrl(rawUrl, allowDataImage = false) {
    if (!rawUrl || typeof rawUrl !== 'string') return '';
    const trimmed = rawUrl.trim();
    if (!trimmed) return '';
    // Strip ASCII control chars and whitespace used to bypass scheme checks
    const normalized = trimmed.replace(/[\u0000-\u0020]+/g, '');
    if (normalized.startsWith('#') || (normalized.startsWith('/') && !normalized.startsWith('//'))) {
        return trimmed;
    }
    const lower = normalized.toLowerCase();
    if (lower.startsWith('https://') || lower.startsWith('http://') || lower.startsWith('mailto:')) {
        return trimmed;
    }
    if (allowDataImage && /^data:image\/(png|jpeg|jpg|gif|webp|avif|bmp);base64,/i.test(normalized)) {
        return trimmed;
    }
    // Relative path without scheme (e.g. "images/pic.jpg") — reject anything with a colon before slash/query/hash
    if (!/^[a-z][a-z0-9+.-]*:/i.test(normalized)) {
        return trimmed;
    }
    return '';
}

/**
 * Strict DOM-based HTML allowlist sanitizer preventing XSS in privileged WebView contexts.
 */
function sanitizeHtmlForInlining(html) {
    if (!html || typeof html !== 'string') return '';

    const STRIP_WITH_CONTENT = new Set([
        'script', 'style', 'iframe', 'object', 'embed', 'applet', 'svg', 'math',
        'head', 'meta', 'link', 'base', 'title', 'template', 'noscript',
        'form', 'input', 'button', 'textarea', 'select', 'option', 'frame', 'frameset'
    ]);

    const ALLOWED_TAGS = new Set([
        'a', 'abbr', 'article', 'aside', 'b', 'bdi', 'bdo', 'blockquote', 'br',
        'caption', 'cite', 'code', 'col', 'colgroup', 'data', 'dd', 'del', 'details',
        'dfn', 'div', 'dl', 'dt', 'em', 'figcaption', 'figure', 'footer',
        'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'header', 'hr', 'i', 'img', 'ins',
        'kbd', 'li', 'main', 'mark', 'nav', 'ol', 'p', 'picture', 'pre', 'q',
        'rp', 'rt', 'ruby', 's', 'samp', 'section', 'small', 'source', 'span',
        'strong', 'sub', 'summary', 'sup', 'table', 'tbody', 'td', 'tfoot', 'th',
        'thead', 'time', 'tr', 'u', 'ul', 'var', 'wbr'
    ]);

    const ALLOWED_ATTRS = new Set([
        'href', 'src', 'srcset', 'alt', 'title', 'class', 'id', 'width', 'height',
        'loading', 'decoding', 'referrerpolicy', 'target', 'rel', 'colspan', 'rowspan',
        'dir', 'lang', 'datetime', 'open', 'start', 'type', 'style',
        'data-seconds', 'data-src', 'data-original', 'data-lazy-src', 'data-video-id'
    ]);

    try {
        const parser = new DOMParser();
        const doc = parser.parseFromString(html, 'text/html');
        if (!doc || !doc.body) return '';

        const walk = (node) => {
            const children = Array.from(node.childNodes);
            for (const child of children) {
                if (child.nodeType === Node.COMMENT_NODE) {
                    child.remove();
                    continue;
                }
                if (child.nodeType !== Node.ELEMENT_NODE) {
                    continue;
                }

                const tag = child.tagName.toLowerCase();
                if (STRIP_WITH_CONTENT.has(tag)) {
                    child.remove();
                    continue;
                }

                walk(child);

                if (!ALLOWED_TAGS.has(tag)) {
                    // Unwrap disallowed non-dangerous container while keeping sanitized children
                    while (child.firstChild) {
                        node.insertBefore(child.firstChild, child);
                    }
                    child.remove();
                    continue;
                }

                for (const attr of Array.from(child.attributes)) {
                    const name = attr.name.toLowerCase();
                    if (name.startsWith('on') || !ALLOWED_ATTRS.has(name)) {
                        child.removeAttribute(attr.name);
                        continue;
                    }
                    if (name === 'href') {
                        const safe = sanitizeSafeUrl(attr.value, false);
                        if (!safe) child.removeAttribute(attr.name);
                        else child.setAttribute('href', safe);
                    } else if (name === 'src' || name === 'data-src' || name === 'data-original' || name === 'data-lazy-src') {
                        const safe = sanitizeSafeUrl(attr.value, tag === 'img');
                        if (!safe) child.removeAttribute(attr.name);
                        else child.setAttribute(attr.name, safe);
                    } else if (name === 'srcset') {
                        const safeEntries = attr.value.split(',').map(part => {
                            const pieces = part.trim().split(/\s+/);
                            const safeU = sanitizeSafeUrl(pieces[0], tag === 'img' || tag === 'source');
                            return safeU ? (pieces[1] ? `${safeU} ${pieces[1]}` : safeU) : '';
                        }).filter(Boolean);
                        if (safeEntries.length > 0) child.setAttribute('srcset', safeEntries.join(', '));
                        else child.removeAttribute('srcset');
                    } else if (name === 'style') {
                        const val = attr.value || '';
                        if (/expression\s*\(|javascript:|vbscript:|@import|behavior\s*:|-moz-binding|url\s*\(/i.test(val)) {
                            child.removeAttribute('style');
                        }
                    }
                }

                if (tag === 'a' && child.getAttribute('target') === '_blank') {
                    child.setAttribute('rel', 'noopener noreferrer');
                }
            }
        };

        walk(doc.body);
        return doc.body.innerHTML;
    } catch (e) {
        console.warn('[PureTidings] HTML sanitizer fallback:', e);
        return escapeHTML(html);
    }
}
if (typeof window !== 'undefined') {
    window.sanitizeSafeUrl = sanitizeSafeUrl;
    window.sanitizeHtmlForInlining = sanitizeHtmlForInlining;
    window.sanitizeHtmlStrict = sanitizeHtmlForInlining;
}

/**
 * Strips non-essential metadata for storage.sync compatibility (8KB limit).
 */
function stripMetadataForSync(key, data) {
    if (!Array.isArray(data)) return data;
    if (key === 'feedTree') {
        return data.map(node => {
            const stripped = { id: node.id, name: node.name, url: node.url, type: node.type, fetchOgImage: node.fetchOgImage };
            if (node.children) stripped.children = stripMetadataForSync('feedTree', node.children);
            return stripped;
        });
    }
    if (key === 'favoritedLinks' || key === 'summaryLinks') {
        return data.map(link => {
            if (link && typeof link === 'object') {
                return {
                    url: link.url,
                    title: link.title,
                    date: link.date,
                    feedId: link.feedId
                };
            }
            return link;
        });
    }
    return data;
}

/**
 * Validates if the data fits within the 8KB sync quota.
 * Chrome QUOTA_BYTES_PER_ITEM is 8192 bytes and includes the key length.
 */
function validateSyncQuota(key, data) {
    const jsonString = JSON.stringify(data);
    const size = new TextEncoder().encode(jsonString).length + key.length;
    const limit = 8192; // 8KB
    return {
        size,
        percent: (size / limit) * 100,
        level: size >= 7800 ? 'red' : (size >= 6500 ? 'yellow' : 'green'),
        isFull: size >= 8100
    };
}

/**
 * Sanitizes an array of links to ensure it contains only valid non-empty strings.
 * If any legacy item is an object with a url key, it extracts that url.
 */
function sanitizeLinksArray(arr) {
    if (!Array.isArray(arr)) return [];
    return arr
        .map(item => {
            if (typeof item === 'string') return item.trim();
            if (item && typeof item === 'object' && typeof item.url === 'string') {
                return item.url.trim();
            }
            return null;
        })
        .filter(item => typeof item === 'string' && item.length > 0);
}

// Ensure critical formatting utilities are globally accessible
if (typeof window !== 'undefined') {
    window.formatDescription = formatDescription;
}