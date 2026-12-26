'use strict';

// Every piece of text the link embedder and the Twitter tracker show to members.
// Kept in one place so it can be translated later (e.g. hooked into the bot's
// language setting): pass a different object with the same keys.

const TEXT = {
  // Tweet cards
  tweeted:        (name) => `${name} posted`,            // tracker header
  quoting:        (name, handle) => `Quoting ${name} (@${handle})`,
  replyingTo:     (handle) => `Replying to @${handle}`,
  viewOnX:        'View on X',
  watchVideo:     'Watch video',
  openOriginal:   'Open original',
  videoTooBig:    'Video is too big to upload here. Use the button to watch it.',
  sensitive:      'Sensitive media',

  // Link reposts
  sharedBy:       (userId) => `<@${userId}>`,            // shown on top of a repost
  couldNotEmbed:  (platform) => `Couldn't embed this ${platform} link:`,
  itemsMissing:   (n, total) => `${n} of ${total} photos/videos couldn't be sent. Open the link to see everything.`,
  maybeIncomplete: 'This post may have more photos. Open the link to see everything.',
  slideshowAlt:   (n) => `Photo slideshow (${n} photos)`,
  platform: { twitter: 'X', tiktok: 'TikTok', instagram: 'Instagram', youtube: 'YouTube' },
};

module.exports = { TEXT };
