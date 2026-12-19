# Kuttappan

A voice assistant that runs on this computer. Built from the
[ShiftLogic Labs guide](https://shiftlogiclabs.in/docs/jarvis-kuttappan).
Press the mic, talk in Malayalam, English or both, and he answers out loud.

He can read your Google Calendar and Gmail, tell you about the projects in
`works.json`, mark them done, and play or stop YouTube videos.
He cannot send mail or create events: his Google access is read only.

## Set up

On a fresh copy, first copy `.env.example` to `.env`.

1. **Gemini key.** Create one at https://aistudio.google.com/apikey and paste it
   after `GEMINI_API_KEY=` in `.env`. He can talk as soon as this is done.
2. **YouTube key.** In https://console.cloud.google.com create a project, enable
   **YouTube Data API v3**, create an API key, and paste it after `YOUTUBE_API_KEY=`.
3. **Google sign-in.** In the same project:
   - Enable **Gmail API** and **Google Calendar API**.
   - Set up the OAuth consent screen (External) and add yourself as a test user.
   - Create an OAuth client ID of type **Web application** with this exact redirect URI:
     `http://localhost:5180/auth/callback`
   - Paste the client ID and secret into `.env`.
   - Reload the page and click **Connect Google**. Google warns that the app is
     unverified, because it is your own. Choose Advanced, then continue.
4. **Projects.** Replace the sample in `works.json` with your own. About five is a good number.
   The file is created from `works.example.json` on first run and stays out of git.

While the Google app is in "Testing", Google ends the sign-in after 7 days.
Click Connect Google again, or set the app to "In production" to stop that.

## Run

Double-click `start.bat`. The page opens at http://localhost:5180.
Use Chrome or Edge. Headphones help while a video is playing.

## Change him

- Voice and accent: `VOICE_NAME` and `VOICE_LANGUAGE` in `.env`.
- Personality: `lib/persona.js`. Keep the PACE block first.

Voice changes apply the next time you press the mic. Personality changes need a restart.

## Privacy

- Keys stay in `.env` and the Google sign-in in `google-token.json`. Both are in `.gitignore`.
- Your voice, `works.json`, and any mail or event he looks up go to the Gemini API.
  On Gemini's free tier Google may use that data to improve its products. On the paid tier it does not.
- The mic turns off after five minutes without talking.

## Test

`npm test`
