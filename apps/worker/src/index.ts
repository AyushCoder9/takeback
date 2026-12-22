// Static files are served by the platform. Only /api/* reaches this code.
export default {
  fetch(request: Request): Response {
    const { pathname } = new URL(request.url);
    if (pathname === "/api/health") return Response.json({ ok: true, service: "takeback" });
    return Response.json({ code: "not_found", message: "No such route." }, { status: 404 });
  },
};
