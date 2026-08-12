import urllib.parse
import httpx
from fastapi import FastAPI, HTTPException
from fastapi.responses import RedirectResponse
from fastapi.middleware.cors import CORSMiddleware
from pytubefix import YouTube

app = FastAPI()

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],  
    allow_methods=["*"],
    allow_headers=["*"],
)

# Array of decentralized servers. If one throws a 502, it instantly tries the next.
PIPED_INSTANCES = [
    "https://pipedapi.kavin.rocks",
    "https://api.piped.projectsegfau.lt",
    "https://pipedapi.in.projectsegfau.lt",
    "https://pipedapi.us.projectsegfau.lt"
]

async def search_youtube(query: str):
    """Searches YouTube via Piped and returns the first video ID"""
    async with httpx.AsyncClient(follow_redirects=True) as client:
        for api_url in PIPED_INSTANCES:
            try:
                res = await client.get(f"{api_url}/search?q={urllib.parse.quote(query)}&filter=all", timeout=5.0)
                if res.status_code == 200:
                    items = res.json().get("items", [])
                    for item in items:
                        if item.get("type") == "stream":
                            return item.get("url").split("?v=")[-1]
            except Exception:
                continue
    return None

@app.get("/api/stream")
async def stream_audio(query: str):
    query = urllib.parse.unquote(query)
    
    # 1. Determine if it's a URL or a Text Search from the Apple API
    video_id = None
    if "youtu.be/" in query:
        video_id = query.split("youtu.be/")[1].split("?")[0]
    elif "youtube.com/watch" in query:
        parsed = urllib.parse.urlparse(query)
        video_id = urllib.parse.parse_qs(parsed.query).get("v", [None])[0]
    else:
        video_id = await search_youtube(query)

    if not video_id:
        raise HTTPException(status_code=404, detail="Could not find audio stream on YouTube.")

    # 2. Try Piped Instances to extract the direct M4A stream
    async with httpx.AsyncClient(follow_redirects=True) as client:
        for api_url in PIPED_INSTANCES:
            try:
                res = await client.get(f"{api_url}/streams/{video_id}", timeout=5.0)
                if res.status_code == 200:
                    data = res.json()
                    m4a_streams = [s for s in data.get("audioStreams", []) if s.get("format") == "M4A"]
                    if m4a_streams:
                        # Grab highest quality
                        best_stream = sorted(m4a_streams, key=lambda x: x.get("bitrate", 0), reverse=True)[0]
                        return RedirectResponse(url=best_stream["url"], status_code=302)
            except Exception:
                continue

    # 3. Last Resort Fallback: If all Piped servers are down, use PyTubeFix
    try:
        yt = YouTube(f"https://youtube.com/watch?v={video_id}", client='WEB_EMBED')
        audio_stream = yt.streams.get_audio_only()
        return RedirectResponse(url=audio_stream.url, status_code=302)
    except Exception as e:
        raise HTTPException(status_code=500, detail="All extraction backends failed.")

if __name__ == "__main__":
    import uvicorn
    uvicorn.run(app, host="0.0.0.0", port=8000)