from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import RedirectResponse
import httpx
import urllib.parse

app = FastAPI()

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],  
    allow_methods=["*"],
    allow_headers=["*"],
)

# A fallback array of decentralized Piped instances
PIPED_INSTANCES = [
    "https://pipedapi.kavin.rocks",
    "https://pipedapi.tokhmi.xyz",
    "https://pipedapi.smnz.de",
    "https://api.piped.projectsegfau.lt"
]

async def get_video_id(url_or_id: str) -> str:
    """Extracts the video ID from a standard YouTube URL"""
    if "youtu.be/" in url_or_id:
        return url_or_id.split("youtu.be/")[1].split("?")[0]
    elif "youtube.com/watch" in url_or_id:
        parsed = urllib.parse.urlparse(url_or_id)
        return urllib.parse.parse_qs(parsed.query).get("v", [None])[0]
    return url_or_id

async def get_piped_data(video_id: str):
    """Hits the Piped APIs, instantly trying the next one if a server is down (502)"""
    async with httpx.AsyncClient(follow_redirects=True) as client:
        for api_url in PIPED_INSTANCES:
            try:
                res = await client.get(f"{api_url}/streams/{video_id}", timeout=5.0)
                if res.status_code == 200:
                    return res.json()
            except Exception:
                continue # If 502 or timeout, try the next server
    raise Exception("All Piped instances are currently overloaded.")

@app.get("/api/info")
async def get_info(yt_url: str):
    try:
        video_id = await get_video_id(urllib.parse.unquote(yt_url))
        if not video_id:
            return {"title": "Invalid YouTube URL"}

        data = await get_piped_data(video_id)
        return {"title": data.get("title", "Unknown Audio Stream")}
    except Exception as e:
        print("INFO ERROR:", str(e))
        return {"title": "Audio Stream (Title Hidden)"}

@app.get("/api/stream")
async def stream_audio(yt_url: str):
    try:
        video_id = await get_video_id(urllib.parse.unquote(yt_url))
        if not video_id:
            raise HTTPException(status_code=400, detail="Invalid YouTube URL")

        data = await get_piped_data(video_id)
        audio_streams = data.get("audioStreams", [])
        m4a_streams = [s for s in audio_streams if s.get("format") == "M4A"]
        
        if not m4a_streams:
            if not audio_streams:
                raise Exception("No audio stream found.")
            m4a_streams = audio_streams
            
        best_stream = sorted(m4a_streams, key=lambda x: x.get("bitrate", 0), reverse=True)[0]
        
        return RedirectResponse(url=best_stream["url"], status_code=302)

    except Exception as e:
        print("EXTRACTION ERROR:", str(e))
        raise HTTPException(status_code=400, detail="Could not extract audio.")

if __name__ == "__main__":
    import uvicorn
    uvicorn.run(app, host="0.0.0.0", port=8000)