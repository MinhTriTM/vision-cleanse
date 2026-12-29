import { useCallback, useEffect, useState } from "react";
import {
  Bookmark,
  Database,
  Eye,
  Heart,
  Loader2,
  MessageSquare,
  Plus,
  Reply,
  Search,
  Send,
  Trash2,
  X,
} from "lucide-react";
import {
  createPost,
  createPostComment,
  deletePost,
  deletePostComment,
  fetchPostDetail,
  fetchPosts,
  likePost,
  savePost,
  unlikePost,
  unsavePost,
  type CommunityPost,
  type PostCategory,
  type PostComment,
} from "../api";
import type { AuthUser } from "../types";

interface Props {
  currentUser: AuthUser | null;
  onRequireAuth: () => void;
  onToast: (msg: string, kind?: "ok" | "err") => void;
}

const CATEGORY_META: Record<PostCategory | "all" | "saved", { label: string; badgeCls: string }> = {
  all: { label: "Tất cả", badgeCls: "bg-slate-100 text-slate-700" },
  discussion: { label: "Thảo luận", badgeCls: "bg-orange-50 text-orange-700 dark:bg-orange-500/15 dark:text-orange-300" },
  showcase: { label: "Showcase", badgeCls: "bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300" },
  preset: { label: "Preset", badgeCls: "bg-amber-50 text-amber-800 dark:bg-amber-500/15 dark:text-amber-300" },
  question: { label: "Hỏi đáp", badgeCls: "bg-sky-50 text-sky-700 dark:bg-sky-500/15 dark:text-sky-300" },
  guide: { label: "Hướng dẫn", badgeCls: "bg-purple-50 text-purple-700 dark:bg-purple-500/15 dark:text-purple-300" },
  saved: { label: "Đã lưu", badgeCls: "bg-orange-50 text-orange-700" },
};

const FILTER_TABS: (PostCategory | "all" | "saved")[] = [
  "all",
  "discussion",
  "showcase",
  "preset",
  "question",
  "guide",
  "saved",
];

export default function CommunityPostsView({ currentUser, onRequireAuth, onToast }: Props) {
  const [filter, setFilter] = useState<PostCategory | "all" | "saved">("all");
  const [query, setQuery] = useState("");
  const [posts, setPosts] = useState<CommunityPost[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(false);

  const [composeOpen, setComposeOpen] = useState(false);
  const [newTitle, setNewTitle] = useState("");
  const [newCategory, setNewCategory] = useState<PostCategory>("discussion");
  const [newTags, setNewTags] = useState("");
  const [newContent, setNewContent] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const [activePost, setActivePost] = useState<CommunityPost | null>(null);
  const [comments, setComments] = useState<PostComment[]>([]);
  const [detailLoading, setDetailLoading] = useState(false);
  const [commentText, setCommentText] = useState("");
  const [replyTo, setReplyTo] = useState<PostComment | null>(null);
  const [commentSending, setCommentSending] = useState(false);

  const loadPosts = useCallback(
    async (reset = false, overrideCursor?: string | null) => {
      if (filter === "saved" && !currentUser) {
        setPosts([]);
        setHasMore(false);
        return;
      }
      setLoading(true);
      try {
        const res = await fetchPosts({
          cursor: reset ? null : (overrideCursor ?? cursor),
          limit: 10,
          category: filter === "all" || filter === "saved" ? undefined : filter,
          q: query.trim() || undefined,
          saved_only: filter === "saved",
        });
        setPosts((prev) => (reset ? res.items : [...prev, ...res.items]));
        setCursor(res.next_cursor);
        setHasMore(res.has_more);
      } catch (err) {
        onToast(err instanceof Error ? err.message : "Không tải được bài viết.", "err");
      } finally {
        setLoading(false);
      }
    },
    [filter, query, cursor, currentUser, onToast],
  );

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadPosts(true, null);
    }, query ? 200 : 0);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filter, query, currentUser?.id]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (composeOpen) setComposeOpen(false);
      else if (activePost) setActivePost(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [composeOpen, activePost]);

  const handleCreatePost = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentUser) {
      onRequireAuth();
      return;
    }
    const tags = newTags
      .split(",")
      .map((t) => t.trim())
      .filter(Boolean)
      .slice(0, 5);
    setSubmitting(true);
    try {
      const created = await createPost({
        title: newTitle.trim(),
        content: newContent.trim(),
        category: newCategory,
        tags,
      });
      setPosts((prev) => [created, ...prev]);
      setNewTitle("");
      setNewContent("");
      setNewTags("");
      setComposeOpen(false);
      onToast("Đã đăng bài viết.");
    } catch (err) {
      onToast(err instanceof Error ? err.message : "Không thể đăng bài viết.", "err");
    } finally {
      setSubmitting(false);
    }
  };

  const handleToggleLike = async (post: CommunityPost) => {
    if (!currentUser) {
      onRequireAuth();
      return;
    }
    const next = !post.liked;
    const prevLikes = post.likes_count;
    const apply = (liked: boolean, count: number) => {
      setPosts((cur) => cur.map((p) => (p.id === post.id ? { ...p, liked, likes_count: count } : p)));
      setActivePost((cur) => (cur && cur.id === post.id ? { ...cur, liked, likes_count: count } : cur));
    };
    apply(next, Math.max(0, prevLikes + (next ? 1 : -1)));
    try {
      const res = next ? await likePost(post.id) : await unlikePost(post.id);
      apply(res.liked, res.likes_count);
    } catch {
      apply(!next, prevLikes);
    }
  };

  const handleToggleSave = async (post: CommunityPost) => {
    if (!currentUser) {
      onRequireAuth();
      return;
    }
    const next = !post.saved;
    const prevSaves = post.saves_count;
    const apply = (saved: boolean, count: number) => {
      setPosts((cur) => cur.map((p) => (p.id === post.id ? { ...p, saved, saves_count: count } : p)));
      setActivePost((cur) => (cur && cur.id === post.id ? { ...cur, saved, saves_count: count } : cur));
    };
    apply(next, Math.max(0, prevSaves + (next ? 1 : -1)));
    try {
      const res = next ? await savePost(post.id) : await unsavePost(post.id);
      apply(res.saved, res.saves_count);
      if (filter === "saved" && !res.saved) {
        setPosts((cur) => cur.filter((p) => p.id !== post.id));
      }
    } catch {
      apply(!next, prevSaves);
    }
  };

  const handleDeletePost = async (post: CommunityPost) => {
    try {
      await deletePost(post.id);
      setPosts((cur) => cur.filter((p) => p.id !== post.id));
      if (activePost?.id === post.id) setActivePost(null);
      onToast("Đã xóa bài viết.");
    } catch (err) {
      onToast(err instanceof Error ? err.message : "Không thể xóa bài viết.", "err");
    }
  };

  const openThread = async (post: CommunityPost) => {
    setActivePost(post);
    setComments([]);
    setReplyTo(null);
    setCommentText("");
    setDetailLoading(true);
    try {
      const full = await fetchPostDetail(post.id, true);
      setActivePost(full);
      setComments(full.comments ?? []);
      setPosts((cur) => cur.map((p) => (p.id === full.id ? { ...p, views_count: full.views_count } : p)));
    } catch (err) {
      onToast(err instanceof Error ? err.message : "Không tải được chi tiết bài viết.", "err");
    } finally {
      setDetailLoading(false);
    }
  };

  const handleSendComment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activePost) return;
    if (!currentUser) {
      onRequireAuth();
      return;
    }
    const text = commentText.trim();
    if (!text) return;
    setCommentSending(true);
    try {
      const res = await createPostComment(activePost.id, {
        content: text,
        parent_id: replyTo?.id ?? null,
      });
      setComments((prev) => [...prev, res.comment]);
      setActivePost((cur) => (cur ? { ...cur, comments_count: res.comments_count } : cur));
      setPosts((cur) =>
        cur.map((p) => (p.id === activePost.id ? { ...p, comments_count: res.comments_count } : p)),
      );
      setCommentText("");
      setReplyTo(null);
    } catch (err) {
      onToast(err instanceof Error ? err.message : "Không thể gửi bình luận.", "err");
    } finally {
      setCommentSending(false);
    }
  };

  const handleDeleteComment = async (cmt: PostComment) => {
    if (!activePost) return;
    try {
      const res = await deletePostComment(activePost.id, cmt.id);
      setComments((prev) => prev.filter((c) => c.id !== cmt.id));
      setActivePost((cur) => (cur ? { ...cur, comments_count: res.comments_count } : cur));
      setPosts((cur) =>
        cur.map((p) => (p.id === activePost.id ? { ...p, comments_count: res.comments_count } : p)),
      );
    } catch (err) {
      onToast(err instanceof Error ? err.message : "Không thể xóa bình luận.", "err");
    }
  };

  const authorMap = new Map(comments.map((c) => [c.id, c.author.display_name]));

  return (
    <div className="space-y-4">
      {/* Filter & Actions Toolbar */}
      <div className="space-y-2.5">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <div className="relative flex-1 sm:max-w-sm">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Tìm bài viết, tag..."
              className="w-full rounded-xl border border-slate-200 bg-white py-2 pl-8 pr-3 text-xs text-slate-800 outline-none transition focus:border-orange-400 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
            />
          </div>
          <button
            type="button"
            onClick={() => {
              if (!currentUser) {
                onRequireAuth();
                return;
              }
              setComposeOpen(true);
            }}
            className="inline-flex shrink-0 items-center justify-center gap-1.5 rounded-xl bg-orange-600 px-3.5 py-2 text-xs font-bold text-white shadow-xs transition hover:bg-orange-700"
          >
            <Plus className="h-4 w-4" />
            Đăng bài
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {FILTER_TABS.map((cat) => (
            <button
              key={cat}
              type="button"
              onClick={() => {
                if (cat === "saved" && !currentUser) {
                  onRequireAuth();
                  return;
                }
                setFilter(cat);
              }}
              className={`shrink-0 whitespace-nowrap rounded-full px-3 py-1.5 text-xs font-bold transition ${
                filter === cat
                  ? "bg-orange-600 text-white shadow-xs"
                  : "border border-slate-200 bg-white text-slate-600 hover:border-orange-300 hover:text-orange-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300"
              }`}
            >
              {CATEGORY_META[cat].label}
            </button>
          ))}
        </div>
      </div>

      {/* Posts List */}
      {loading && posts.length === 0 ? (
        <div className="flex items-center justify-center rounded-2xl border border-slate-200 bg-white py-12 dark:border-slate-800 dark:bg-slate-900">
          <Loader2 className="h-5 w-5 animate-spin text-orange-600" />
        </div>
      ) : posts.length === 0 ? (
        <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-slate-300 bg-slate-50/70 px-6 py-12 text-center dark:border-slate-700 dark:bg-slate-900">
          <MessageSquare className="mb-2 h-8 w-8 text-slate-400" />
          <p className="text-sm font-bold text-slate-800 dark:text-slate-100">
            {filter === "saved" ? "Chưa có bài viết đã lưu" : "Chưa có bài viết nào"}
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {posts.map((post) => (
            <article
              key={post.id}
              className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-xs transition hover:border-orange-300 dark:border-slate-800 dark:bg-slate-900 dark:hover:border-orange-500/50"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="flex min-w-0 items-center gap-2.5">
                  {post.author.avatar_url ? (
                    <img
                      src={post.author.avatar_url}
                      alt={post.author.display_name}
                      className="h-8 w-8 shrink-0 rounded-full object-cover ring-1 ring-orange-200"
                    />
                  ) : (
                    <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-orange-600 text-xs font-bold text-white">
                      {post.author.display_name.slice(0, 1).toUpperCase()}
                    </span>
                  )}
                  <div className="min-w-0">
                    <p className="truncate text-xs font-bold text-slate-900 dark:text-white">
                      {post.author.display_name}{" "}
                      <span className="font-normal text-slate-400">@{post.author.username}</span>
                    </p>
                    <p className="text-[11px] text-slate-400">{post.created_at}</p>
                  </div>
                </div>
                <span className={`shrink-0 rounded-full px-2.5 py-0.5 text-[10px] font-bold ${CATEGORY_META[post.category].badgeCls}`}>
                  {CATEGORY_META[post.category].label}
                </span>
              </div>

              <button
                type="button"
                onClick={() => void openThread(post)}
                className="mt-3 block w-full text-left"
              >
                <h3 className="text-base font-bold text-slate-900 transition hover:text-orange-600 dark:text-white dark:hover:text-orange-400">
                  {post.title}
                </h3>
                <p className="mt-1 line-clamp-3 whitespace-pre-line text-sm leading-relaxed text-slate-600 dark:text-slate-300">
                  {post.content}
                </p>
              </button>

              {(post.dataset || post.tags.length > 0) && (
                <div className="mt-3 flex flex-wrap items-center gap-1.5">
                  {post.dataset && (
                    <span className="inline-flex items-center gap-1 rounded-md border border-orange-200 bg-orange-50/70 px-2 py-0.5 text-[11px] font-semibold text-orange-700 dark:border-orange-500/30 dark:bg-orange-500/10 dark:text-orange-300">
                      <Database className="h-3 w-3" />
                      {post.dataset.title} ({post.dataset.format})
                    </span>
                  )}
                  {post.tags.map((tg) => (
                    <span
                      key={tg}
                      className="rounded-md bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-600 dark:bg-slate-800 dark:text-slate-300"
                    >
                      #{tg}
                    </span>
                  ))}
                </div>
              )}

              <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-3 text-xs text-slate-500 dark:border-slate-800 dark:text-slate-400">
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void handleToggleLike(post)}
                    className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 font-semibold transition ${
                      post.liked
                        ? "bg-rose-50 text-rose-600 dark:bg-rose-500/15 dark:text-rose-400"
                        : "hover:bg-slate-100 dark:hover:bg-slate-800"
                    }`}
                  >
                    <Heart className="h-3.5 w-3.5" fill={post.liked ? "currentColor" : "none"} />
                    {post.likes_count}
                  </button>
                  <button
                    type="button"
                    onClick={() => void openThread(post)}
                    className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1 font-semibold transition hover:bg-slate-100 dark:hover:bg-slate-800"
                  >
                    <MessageSquare className="h-3.5 w-3.5" />
                    {post.comments_count}
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleToggleSave(post)}
                    className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 font-semibold transition ${
                      post.saved
                        ? "bg-orange-50 text-orange-600 dark:bg-orange-500/15 dark:text-orange-400"
                        : "hover:bg-slate-100 dark:hover:bg-slate-800"
                    }`}
                  >
                    <Bookmark className="h-3.5 w-3.5" fill={post.saved ? "currentColor" : "none"} />
                    {post.saves_count}
                  </button>
                  <span className="inline-flex items-center gap-1 px-2 text-[11px] text-slate-400">
                    <Eye className="h-3.5 w-3.5" />
                    {post.views_count}
                  </span>
                </div>

                {post.is_owner && (
                  <button
                    type="button"
                    onClick={() => void handleDeletePost(post)}
                    aria-label="Xóa bài viết"
                    className="rounded-lg p-1.5 text-slate-400 transition hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-500/15"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
            </article>
          ))}

          {hasMore && (
            <div className="flex justify-center pt-2">
              <button
                type="button"
                disabled={loading}
                onClick={() => void loadPosts(false)}
                className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-bold text-slate-700 transition hover:border-orange-300 hover:text-orange-700 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
              >
                {loading && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                Xem thêm
              </button>
            </div>
          )}
        </div>
      )}

      {/* Compose Post Modal */}
      {composeOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Đăng bài viết cộng đồng"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4 backdrop-blur-xs"
        >
          <form
            onSubmit={handleCreatePost}
            className="w-full max-w-lg rounded-2xl border border-slate-200 bg-white p-5 shadow-2xl dark:border-slate-700 dark:bg-slate-900"
          >
            <div className="mb-4 flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900 dark:text-white">Đăng bài viết mới</h3>
              <button
                type="button"
                onClick={() => setComposeOpen(false)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-600 dark:hover:bg-slate-800"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="space-y-3">
              <input
                type="text"
                required
                minLength={3}
                maxLength={200}
                value={newTitle}
                onChange={(e) => setNewTitle(e.target.value)}
                placeholder="Tiêu đề bài viết..."
                className="w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm outline-none focus:border-orange-400 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
              />
              <div className="grid gap-3 sm:grid-cols-2">
                <select
                  value={newCategory}
                  onChange={(e) => setNewCategory(e.target.value as PostCategory)}
                  className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold outline-none focus:border-orange-400 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                >
                  <option value="discussion">Thảo luận</option>
                  <option value="showcase">Showcase</option>
                  <option value="preset">Preset</option>
                  <option value="question">Hỏi đáp</option>
                  <option value="guide">Hướng dẫn</option>
                </select>
                <input
                  type="text"
                  value={newTags}
                  onChange={(e) => setNewTags(e.target.value)}
                  placeholder="Tags (phân cách dấu phẩy)"
                  className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs outline-none focus:border-orange-400 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                />
              </div>
              <textarea
                required
                rows={5}
                maxLength={10000}
                value={newContent}
                onChange={(e) => setNewContent(e.target.value)}
                placeholder="Chia sẻ kinh nghiệm làm sạch dataset, cấu hình ngưỡng hoặc câu hỏi..."
                className="w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm outline-none focus:border-orange-400 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
              />
            </div>

            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setComposeOpen(false)}
                className="rounded-xl border border-slate-200 px-4 py-2 text-xs font-bold text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
              >
                Hủy
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="inline-flex items-center gap-1.5 rounded-xl bg-orange-600 px-4 py-2 text-xs font-bold text-white shadow-xs transition hover:bg-orange-700 disabled:opacity-60"
              >
                {submitting && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                Đăng bài
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Post Detail & Comments Modal */}
      {activePost && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Chi tiết bài viết"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4 backdrop-blur-xs"
        >
          <div className="flex max-h-[88vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl dark:border-slate-700 dark:bg-slate-900">
            <div className="flex items-start justify-between gap-3 border-b border-slate-100 px-5 py-4 dark:border-slate-800">
              <div className="min-w-0">
                <span className={`inline-block rounded-full px-2.5 py-0.5 text-[10px] font-bold ${CATEGORY_META[activePost.category].badgeCls}`}>
                  {CATEGORY_META[activePost.category].label}
                </span>
                <h3 className="mt-1.5 text-lg font-bold text-slate-900 dark:text-white">
                  {activePost.title}
                </h3>
                <p className="mt-0.5 text-xs text-slate-400">
                  {activePost.author.display_name} (@{activePost.author.username}) · {activePost.created_at}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setActivePost(null)}
                aria-label="Đóng chi tiết bài viết"
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-600 dark:hover:bg-slate-800"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto px-5 py-4">
              <p className="whitespace-pre-line text-sm leading-relaxed text-slate-700 dark:text-slate-200">
                {activePost.content}
              </p>

              <div className="mt-4 flex items-center gap-2 border-y border-slate-100 py-2.5 text-xs dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => void handleToggleLike(activePost)}
                  className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 font-semibold ${
                    activePost.liked
                      ? "bg-rose-50 text-rose-600 dark:bg-rose-500/15 dark:text-rose-400"
                      : "text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"
                  }`}
                >
                  <Heart className="h-3.5 w-3.5" fill={activePost.liked ? "currentColor" : "none"} />
                  {activePost.likes_count}
                </button>
                <button
                  type="button"
                  onClick={() => void handleToggleSave(activePost)}
                  className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 font-semibold ${
                    activePost.saved
                      ? "bg-orange-50 text-orange-600 dark:bg-orange-500/15 dark:text-orange-400"
                      : "text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"
                  }`}
                >
                  <Bookmark className="h-3.5 w-3.5" fill={activePost.saved ? "currentColor" : "none"} />
                  {activePost.saves_count}
                </button>
                <span className="ml-auto inline-flex items-center gap-1 text-[11px] text-slate-400">
                  <Eye className="h-3.5 w-3.5" /> {activePost.views_count} lượt xem
                </span>
              </div>

              <div className="mt-4 space-y-3">
                <h4 className="text-xs font-bold uppercase tracking-wide text-slate-500">
                  Bình luận ({activePost.comments_count})
                </h4>
                {detailLoading ? (
                  <div className="flex justify-center py-6">
                    <Loader2 className="h-4 w-4 animate-spin text-orange-600" />
                  </div>
                ) : comments.length === 0 ? (
                  <p className="rounded-xl bg-slate-50 px-3 py-4 text-center text-xs text-slate-400 dark:bg-slate-800/50">
                    Chưa có bình luận nào.
                  </p>
                ) : (
                  <div className="space-y-2.5">
                    {comments.map((cmt) => {
                      const replyName = cmt.parent_id ? authorMap.get(cmt.parent_id) : null;
                      return (
                        <div
                          key={cmt.id}
                          className={`rounded-xl border border-slate-100 bg-slate-50/70 p-3 text-xs dark:border-slate-800 dark:bg-slate-800/50 ${
                            cmt.parent_id ? "ml-6" : ""
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-bold text-slate-800 dark:text-slate-100">
                              {cmt.author.display_name}{" "}
                              <span className="font-normal text-slate-400">@{cmt.author.username}</span>
                              {replyName && (
                                <span className="ml-1.5 font-normal text-orange-600">
                                  trả lời {replyName}
                                </span>
                              )}
                            </span>
                            <div className="flex items-center gap-1.5">
                              <span className="text-[10px] text-slate-400">{cmt.created_at}</span>
                              <button
                                type="button"
                                onClick={() => setReplyTo(cmt)}
                                className="rounded p-1 text-slate-400 hover:bg-white hover:text-orange-600 dark:hover:bg-slate-700"
                                title="Trả lời"
                              >
                                <Reply className="h-3 w-3" />
                              </button>
                              {cmt.can_delete && (
                                <button
                                  type="button"
                                  onClick={() => void handleDeleteComment(cmt)}
                                  className="rounded p-1 text-slate-400 hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-500/15"
                                  title="Xóa bình luận"
                                >
                                  <Trash2 className="h-3 w-3" />
                                </button>
                              )}
                            </div>
                          </div>
                          <p className="mt-1 whitespace-pre-line text-slate-700 dark:text-slate-200">
                            {cmt.content}
                          </p>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>

            <form
              onSubmit={handleSendComment}
              className="border-t border-slate-100 bg-slate-50/70 p-3 dark:border-slate-800 dark:bg-slate-900"
            >
              {replyTo && (
                <div className="mb-2 flex items-center justify-between rounded-lg bg-orange-50 px-2.5 py-1 text-[11px] text-orange-700 dark:bg-orange-500/15 dark:text-orange-300">
                  <span>Đang trả lời {replyTo.author.display_name}</span>
                  <button type="button" onClick={() => setReplyTo(null)}>
                    <X className="h-3 w-3" />
                  </button>
                </div>
              )}
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  value={commentText}
                  onChange={(e) => setCommentText(e.target.value)}
                  placeholder={currentUser ? "Viết bình luận..." : "Đăng nhập để bình luận..."}
                  onFocus={() => {
                    if (!currentUser) onRequireAuth();
                  }}
                  className="flex-1 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs outline-none focus:border-orange-400 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                />
                <button
                  type="submit"
                  disabled={commentSending || !commentText.trim()}
                  className="inline-flex items-center gap-1 rounded-xl bg-orange-600 px-3.5 py-2 text-xs font-bold text-white transition hover:bg-orange-700 disabled:opacity-50"
                >
                  {commentSending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Send className="h-3.5 w-3.5" />}
                  Gửi
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
