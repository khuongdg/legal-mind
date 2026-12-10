# 📋 KẾ HOẠCH TRIỂN KHAI CHI TIẾT: CẢI TIẾN RAG + LLM CHO TÌNH HUỐNG PHÁP LÝ (LEGAL-MIND)

> **Dự án**: Legal-Mind  
> **Kiến trúc mô hình**: 
> - **Tiền xử lý (Decomposition & Classification)**: `Claude Haiku` / `GPT-4o-mini` (Tốc độ cao, độ trễ < 800ms)
> - **Lập luận & Tổng hợp (IRAC Reasoning)**: `Claude 3.5 Sonnet` qua OpenRouter (Sâu sắc, chuẩn mực như Luật sư)
> - **Giao diện (UI)**: Tab/Card 3 phần trực quan `[Tóm tắt sự kiện]` - `[Căn cứ luật]` - `[Phân tích chuyên sâu]`

---

## 1. MÔ HÌNH KIẾN TRÚC TỔNG THỂ (PIPELINE ARCHITECTURE)

```mermaid
flowchart TD
    UserInput["1. Câu hỏi Tình huống\n(VD: A bán tranh cho B, C vận chuyển gặp mưa...)"] --> FastClassifier["2. Intent Classifier & Scenario Detector\n(Fast Model: Claude Haiku / GPT-4o-mini)"]
    
    FastClassifier --> FastDecomposer["3. Fact Extraction & Sub-queries Decomposer\n(Fast Model: Claude Haiku / GPT-4o-mini)\n- Chủ thể: A (Bán), B (Mua), C (Vận chuyển)\n- Sự kiện: Giao tại nhà, mưa nhòe tranh, lỗi C"]
    
    FastDecomposer --> SubQ1["Sub-query 1: Thời điểm chuyển giao rủi ro đối với tài sản mua bán"]
    FastDecomposer --> SubQ2["Sub-query 2: Trách nhiệm khi bên thứ ba thực hiện nghĩa vụ thay"]
    FastDecomposer --> SubQ3["Sub-query 3: Điều kiện xác định sự kiện bất khả kháng"]
    FastDecomposer --> SubQ4["Sub-query 4: Nghĩa vụ bảo đảm chất lượng vật mua bán và bồi thường"]

    SubQ1 & SubQ2 & SubQ3 & SubQ4 --> RAGRetriever["4. Parallel Hybrid Search (PostgreSQL)\n(Dense pgvector + Full-text tsvector)"]
    
    RAGRetriever --> RRF["5. Reciprocal Rank Fusion & Deduplication\n(Gom Top 5-7 Điều cốt lõi: Đ441, Đ283, Đ156, Đ444, Đ597 BLDS)"]
    
    RRF --> SonnetIRAC["6. IRAC Legal Reasoner\n(Reasoning Model: Claude 3.5 Sonnet)\n- Lập luận đa chiều, kiểm tra điều kiện loại trừ\n- Sinh cấu trúc 3 phần chuẩn"]
    
    SonnetIRAC --> GroundingVal{"7. Dual-Tier Grounding Validator"}
    GroundingVal -- "Hợp lệ" --> UIResponse["8. Trả về kết quả hiển thị trên UI 3 Tab/Card"]
    GroundingVal -- "Cần chỉnh lý quote" --> SonnetRepair["Tự sửa lỗi (Self-Correction)"]
    SonnetRepair --> UIResponse
```

---

## 2. CHI TIẾT THIẾT KẾ CÁC GIAI ĐOẠN TRIỂN KHAI

### 🚀 Giai đoạn 1: Backend - Phân loại & Phân rã Tình huống (Decomposition)
*Model phụ trách: `Claude Haiku` hoặc `GPT-4o-mini`*

- **File**: `apps/api/src/modules/chat/scenario-decomposer.ts`
- **Nhiệm vụ**:
  - Nhận diện câu hỏi có phải là câu chuyện tình huống tranh chấp (Case Scenario) hay không.
  - Bóc tách thực thể và quan hệ:
    ```typescript
    export interface LegalScenarioAnalysis {
      isScenario: boolean;
      parties: Array<{ name: string; role: string }>; // VD: [{ name: "A", role: "Bên bán tranh" }, { name: "B", role: "Bên mua" }, { name: "C", role: "Người vận chuyển" }]
      keyFacts: string[]; // VD: ["Thỏa thuận giao tranh tận nhà B", "B đã thanh toán 2 triệu", "C gặp mưa không dừng trú vì chở nhiều tranh", "Tranh bị nhòe mực khi B nhận"]
      disputeIssue: string; // "B yêu cầu A bồi thường thiệt hại bức tranh bị hư hỏng do vận chuyển"
      subQueries: string[]; // 2-4 câu truy vấn chuẩn thuật ngữ pháp lý
    }
    ```
  - Prompt tối ưu hóa cho Haiku/GPT-4o-mini với `response_format: { type: "json_object" }` để đạt thời gian phản hồi tức thì.

---

### 🔍 Giai đoạn 2: Backend - Nâng cấp RAG Tìm kiếm Đa chặng (Multi-Query RAG)
*Xử lý tại PostgreSQL & LegalRAGService*

- **File**: `apps/api/src/modules/rag/service.ts`
- **Nhiệm vụ**:
  - Viết hàm `searchMultiQuery(queries: string[], options)`:
    - Chạy song song truy vấn hybrid cho từng sub-query.
    - Áp dụng **Reciprocal Rank Fusion (RRF)** để tính điểm tổng hợp cho từng chunk/Điều luật:
      $$RRF(d) = \sum_{q \in Q} \frac{1}{60 + \text{rank}(q, d)}$$
    - Tăng `limit` lên 5-7 Điều khoản khi câu hỏi là tình huống (thay vì cố định 3 như hiện tại).
  - Tinh chỉnh `hasLexicalSupport`: Đối với các sub-queries đã được chuẩn hóa bởi Decomposer, giảm độ khắt khe của bộ lọc từ vựng để không loại bỏ các Điều luật cốt lõi khi vector score cao.

---

### 🧠 Giai đoạn 3: Backend - Lập luận Pháp lý IRAC & Dual-Tier Grounding
*Model phụ trách: `Claude 3.5 Sonnet` qua OpenRouter*

- **File**: `apps/api/src/modules/chat/irac-engine.ts` & `apps/api/src/modules/chat/grounding.ts`
- **Nhiệm vụ**:
  - Gửi dữ liệu gồm: `keyFacts`, `parties`, và các `citations` (Top Điều khoản đã truy xuất) vào Claude 3.5 Sonnet.
  - Cấu trúc Prompt yêu cầu sinh JSON phản hồi chuẩn 3 khối:
    1. **`factSummary`**: Tóm tắt ngắn gọn các bên, dòng sự kiện và tranh chấp cốt lõi.
    2. **`legalBases`**: Danh sách Điều/Khoản áp dụng kèm trích dẫn nguyên văn và ý nghĩa pháp lý.
    3. **`detailedAnalysis`**: 
       - *Issue*: Vấn đề pháp lý mấu chốt.
       - *Rule*: Các quy định áp dụng (Đ441, Đ283, Đ156, Đ444, Đ597 BLDS 2015).
       - *Application*: Đối chiếu hành vi của C và trách nhiệm của A; phân tích vì sao không được coi là bất khả kháng.
       - *Conclusion & Advice*: Kết luận quyền yêu cầu của B và quyền bồi hoàn của A đối với C.
  - **Dual-Tier Grounding Validator**:
    - *Tier 1 (Statutory Grounding)*: Kiểm tra `quote` của các Điều luật phải khớp 100% với văn bản pháp luật đã nạp trong DB (giữ vững nguyên tắc chống ảo giác).
    - *Tier 2 (Inference Grounding)*: Cho phép phần phân tích áp dụng chứa các thực thể của vụ việc (A, B, C, tranh, mưa), đồng thời đảm bảo không tự bịa đặt mức phạt hoặc chế tài hình sự trái với văn bản.

---

### 🎨 Giai đoạn 4: Frontend - Thiết kế UI Tab/Card 3 Phần Trực Quan
*Xử lý tại React / Tailwind CSS trong `apps/web`*

- **File**: `apps/web/src/components/LegalChatView.tsx` & component mới `ScenarioAnalysisCard.tsx`
- **Nhiệm vụ**:
  - Khi tin nhắn trả về có chứa trường `scenarioResult`, hiển thị bộ **Tab/Card 3 chế độ**:

```
┌────────────────────────────────────────────────────────────────────────┐
│ ⚖️ KẾT QUẢ PHÂN TÍCH TÌNH HUỐNG PHÁP LÝ                                │
├────────────────────────────────────────────────────────────────────────┤
│ [ 📌 Tóm tắt sự kiện ]  |  [ 📜 Căn cứ luật ]  |  [ 💡 Phân tích sâu ] │
├────────────────────────────────────────────────────────────────────────┤
│ TAB 1: TÓM TẮT SỰ KIỆN                                                 │
│ • Các chủ thể:                                                         │
│   - A: Bên bán bức tranh "Êm" (đã nhận 2 triệu VNĐ)                    │
│   - B: Bên mua (thỏa thuận nhận tranh tại nhà)                         │
│   - C: Người vận chuyển do A giao việc/thuê                             │
│ • Diễn biến then chốt:                                                 │
│   - C gặp mưa nhưng không dừng lại trú mưa vì chở quá nhiều tranh.     │
│   - B kiểm tra tại thời điểm nhận tranh thì phát hiện tranh bị nhòe.   │
│ • Vấn đề tranh chấp: B yêu cầu A bồi thường thiệt hại bức tranh.       │
├────────────────────────────────────────────────────────────────────────┤
│ TAB 2: CĂN CỨ LUẬT (Click để mở CitationDrawer)                        │
│ 1. [Điều 441 BLDS 2015] - Thời điểm chịu rủi ro đối với tài sản mua bán│
│ 2. [Điều 283 BLDS 2015] - Thực hiện nghĩa vụ thông qua người thứ ba   │
│ 3. [Điều 156 BLDS 2015] - Sự kiện bất khả kháng và trở ngại khách quan │
│ 4. [Điều 444, 445 BLDS] - Trách nhiệm do giao tài sản không đúng chất   │
├────────────────────────────────────────────────────────────────────────┤
│ TAB 3: PHÂN TÍCH CHUYÊN SÂU (IRAC)                                     │
│ • Vấn đề pháp lý: A có phải bồi thường thiệt hại cho B không?          │
│ • Phân tích áp dụng:                                                   │
│   - Về rủi ro: Hai bên thỏa thuận giao tại nhà B, nên trước khi B      │
│     nhận tài sản hoàn tất, rủi ro hư hỏng vẫn thuộc về A (Đ441).        │
│   - Về người thứ ba C: A ủy quyền/giao C vận chuyển thì A vẫn phải      │
│     chịu trách nhiệm với B về việc thực hiện nghĩa vụ đó (Đ283).       │
│   - Về sự kiện bất khả kháng: C chủ quan không trú mưa vì chở nhiều    │
│     tranh, không đáp ứng điều kiện bất khả kháng (Đ156).               │
│ • Kết luận & Khuyến nghị:                                              │
│   - B có quyền yêu cầu A bồi thường toàn bộ thiệt hại hoặc đổi tranh.   │
│   - Sau khi bồi thường cho B, A có quyền yêu cầu C bồi hoàn lại tiền.  │
└────────────────────────────────────────────────────────────────────────┘
```

---

## 3. CHECKLIST CÁC FILE CẦN TẠO MỚI & CHỈNH SỬA

| File | Hành động | Mục đích |
| :--- | :---: | :--- |
| `packages/legal-schemas/src/chat.ts` | **Cập nhật** | Bổ sung Schema cho `ScenarioResult`, `Parties`, `DetailedIRAC` |
| `apps/api/src/modules/chat/scenario-decomposer.ts` | **Tạo mới** | Prompt bóc tách thực thể & tạo sub-queries dùng Haiku/GPT-4o-mini |
| `apps/api/src/modules/rag/service.ts` | **Cập nhật** | Thêm hàm `searchMultiQuery()` & thuật toán RRF ranking |
| `apps/api/src/modules/chat/irac-engine.ts` | **Tạo mới** | Prompt & logic sinh phân tích IRAC dùng Claude 3.5 Sonnet |
| `apps/api/src/modules/chat/grounding.ts` | **Cập nhật** | Tinh chỉnh Dual-Tier Grounding cho câu hỏi tình huống |
| `apps/api/src/modules/chat/service.ts` | **Cập nhật** | Định tuyến luồng xử lý `LEGAL_SCENARIO` trong `processLegalChat` |
| `apps/web/src/components/ScenarioAnalysisCard.tsx`| **Tạo mới** | Component hiển thị Tab/Card trực quan 3 phần |
| `apps/web/src/components/LegalChatView.tsx` | **Cập nhật** | Tích hợp render `ScenarioAnalysisCard` khi có kết quả tình huống |

---

## 4. KẾ HOẠCH THỰC HIỆN THEO BƯỚC (EXECUTION STEPS)

1. **Bước 1**: Cập nhật Schemas (`packages/legal-schemas`) để chuẩn hóa dữ liệu trao đổi giữa API và Web.
2. **Bước 2**: Xây dựng `scenario-decomposer.ts` kết nối mô hình Fast (Haiku / 4o-mini).
3. **Bước 3**: Cải tiến `LegalRAGService` với tìm kiếm song song multi-query & RRF.
4. **Bước 4**: Xây dựng `irac-engine.ts` kết nối mô hình Claude 3.5 Sonnet qua OpenRouter và tích hợp Dual-Tier Grounding.
5. **Bước 5**: Tích hợp luồng vào `LegalChatService` tại `apps/api`.
6. **Bước 6**: Xây dựng UI Component `ScenarioAnalysisCard` 3 Tab/Card trên `apps/web`.
7. **Bước 7**: Chạy thử nghiệm thực tế với tình huống của Họa sỹ A, B và người giao hàng C để thẩm định chất lượng.

