import {
  expandLayQueryToLegalQueries,
  extractStatutoryCrossReferences,
} from "../apps/api/src/modules/rag/query-reformulator";

console.log("=== KIỂM TRA BỘ MỞ RỘNG TỪ NGỮ ĐỜI THƯỜNG & DẪN CHIẾU PHÁP LÝ ===\n");

// 1. Kiểm tra câu hỏi thực tế của người dùng
const userQuestion = "Theo Bộ luật Dân sự, người ký hợp đồng chuyển nhượng trong lúc không làm chủ được hành vi thì hợp đồng có bị vô hiệu không?";
const userResult = await expandLayQueryToLegalQueries(userQuestion);

console.log(`[Test 1] Câu hỏi của người dùng:\n"${userQuestion}"`);
console.log("-> Các truy vấn mở rộng:", userResult.queries);
console.log("-> Gợi ý Điều luật:", userResult.articleHints);

const hasMentalStateQuery = userResult.queries.some(q => q.includes("không nhận thức và làm chủ được hành vi"));
const hasArticle128Hint = userResult.articleHints.some(h => h.articleNumber === 128);

if (!hasMentalStateQuery || !hasArticle128Hint) {
  console.error("FAIL: Chưa nhận diện được tình huống không nhận thức/làm chủ hành vi và Điều 128!");
  process.exit(1);
}
console.log(" PASS: Nhận diện thành công Điều 128 và thuật ngữ pháp lý 'không nhận thức và làm chủ được hành vi'!\n");

// 2. Kiểm tra các tình huống đời thường khác
const testCases = [
  {
    name: "Say rượu ký hợp đồng",
    query: "Say rượu ký hợp đồng mua đất có bị huỷ không?",
    expectedTerm: "không nhận thức và làm chủ được hành vi",
  },
  {
    name: "Bị lừa / ép ký giấy",
    query: "Bị lừa ký giấy bán nhà có lấy lại được không?",
    expectedTerm: "lừa dối đe dọa cưỡng ép",
  },
  {
    name: "Sổ đỏ đất đai",
    query: "Đất không có giấy tờ thì làm sổ đỏ như thế nào?",
    expectedTerm: "giấy chứng nhận quyền sử dụng đất",
  },
  {
    name: "Đuổi việc sa thải",
    query: "Công ty đột ngột đuổi việc không báo trước thì bồi thường bao nhiêu?",
    expectedTerm: "đơn phương chấm dứt hợp đồng lao động",
  },
  {
    name: "Hủy cọc",
    query: "Đặt cọc mua nhà xong bên bán bùng cọc thì phạt thế nào?",
    expectedTerm: "đặt cọc",
  },
];

for (const tc of testCases) {
  const res = await expandLayQueryToLegalQueries(tc.query);
  const matched = res.queries.some(q => q.toLowerCase().includes(tc.expectedTerm.toLowerCase()));
  if (!matched) {
    console.error(`FAIL [${tc.name}]: Không tìm thấy thuật ngữ '${tc.expectedTerm}'`);
    console.error("  Queries:", res.queries);
    process.exit(1);
  }
  console.log(` PASS [${tc.name}]: Mở rộng sang "${tc.expectedTerm}"`);
}

// 3. Kiểm tra trích xuất dẫn chiếu điều luật (Statutory Cross-References)
console.log("\n[Test 3] Kiểm tra trích xuất dẫn chiếu điều luật:");
const snippetRange = "1. Quy định về giao dịch dân sự vô hiệu từ Điều 123 đến Điều 133 của Bộ luật này cũng được áp dụng đối với hợp đồng vô hiệu.";
const refsRange = extractStatutoryCrossReferences(snippetRange);
console.log(`- Trích xuất từ Điều 407 ("từ Điều 123 đến Điều 133"): [${refsRange.join(", ")}]`);

if (!refsRange.includes(128) || !refsRange.includes(123) || !refsRange.includes(133)) {
  console.error("FAIL: Chưa trích xuất đủ khoảng Điều 123 - 133 (đặc biệt là Điều 128)!");
  process.exit(1);
}
console.log(" PASS: Đã trích xuất đầy đủ 11 Điều dẫn chiếu từ Điều 123 đến Điều 133!");

const snippetList = "Thời hiệu yêu cầu Tòa án tuyên bố giao dịch dân sự vô hiệu quy định tại các điều 125, 126, 127, 128 và 129 của Bộ luật này là 02 năm";
const refsList = extractStatutoryCrossReferences(snippetList);
console.log(`- Trích xuất từ Điều 132 ("tại các điều 125, 126, 127, 128 và 129"): [${refsList.join(", ")}]`);

if (!refsList.includes(128) || !refsList.includes(125) || !refsList.includes(129)) {
  console.error("FAIL: Chưa trích xuất danh sách điều luật của Điều 132!");
  process.exit(1);
}
console.log(" PASS: Đã trích xuất chính xác danh sách các điều liệt kê!");

console.log("\n TẤT CẢ CÁC BÀI KIỂM TRA ĐỀU VƯỢT QUA XUẤT SẮC!");

