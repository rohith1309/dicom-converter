const [localApiUrl, setLocalApiUrl] = useState(
  process.env.NEXT_PUBLIC_ECHO_AI_URL || 'http://127.0.0.1:8000/analyze-study'
);
